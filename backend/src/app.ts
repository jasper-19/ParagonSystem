import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import routes from "./routes";
import { askRouter } from "./modules/ask/ask.routes";
import pool from "./config/db";
import { localUploadsMiddleware } from "./storage/local-uploads.middleware";
import { requestReceiveDeadline } from "./middlewares/request-receive-deadline";
import { errorHandler } from "./middlewares/errorHandler";
import { getAllowedOrigins, getRequestSecurityConfig } from "./config/security";
import { protectRequestTarget } from "./middlewares/request-target";
import { csrfProtection } from "./middlewares/csrf";
import { enforceMaintenanceMode } from "./middlewares/maintenance";
import { pdfConfig } from "./config/pdf";
import { pdfProcessor } from "./modules/special-issues/pdf-processing/ghostscript-pdf.processor";
import { cachedProbe } from "./utils/cached-probe";
import { auditRequestFailures } from "./modules/activity-logs/activity-log.middleware";
import { mediaDeliveryMode } from './storage/publication-media-path';

const app = express();
const requestSecurity = getRequestSecurityConfig();

app.use(requestReceiveDeadline);

app.set("etag", "strong"); // Enable strong ETag headers for caching
app.disable("x-powered-by");
app.set("trust proxy", requestSecurity.trustedProxyHops || false);

app.use((req, res, next) => {
  if (req.method === "TRACE" || req.method === "CONNECT") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  next();
});

// Secure HTTP response headers (XSS protection, clickjacking, etc.)
app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  })
);

app.use(auditRequestFailures);

// Restrict CORS to the Angular frontend origin only
const allowedOrigins = getAllowedOrigins();

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Protection",
      "Range",
      "If-Range",
    ],
    exposedHeaders: ["X-Page", "X-Page-Size", "X-Has-More", "Accept-Ranges", "Content-Range", "Content-Encoding", "ETag", "Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset", "RateLimit-Policy"],
    credentials: true,
    maxAge: 600,
  })
);

app.use(protectRequestTarget);

function isBodylessRead(req: express.Request): boolean {
  return ['GET', 'HEAD'].includes(req.method) && !req.get('transfer-encoding') &&
    Number(req.get('content-length') ?? 0) === 0;
}

function isProtectedMediaRead(req: express.Request): boolean {
  return isBodylessRead(req) &&
    /^\/media\/(?:[a-f0-9-]{36}\/file|objects\/(?:media|articles|special-issues)\/[^/].*)$/.test(req.path) &&
    mediaDeliveryMode() !== 'legacy';
}

// Pages and image variants share the backend after media cutover. Keep their
// request budget separate from sign-in, recruitment and other API requests.
app.use('/api', rateLimit({
  windowMs: 60_000,
  limit: requestSecurity.mediaLimit,
  skip: req => !isProtectedMediaRead(req),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.set("Cache-Control", "no-store").status(429).json({ error: "Too many media requests. Please try again later." });
  },
}));

// Apply the per-IP limit before buffering or parsing request bodies.
const apiLimiter = rateLimit({
  windowMs: requestSecurity.apiWindowMs,
  limit: requestSecurity.apiLimit,
  standardHeaders: true,
  legacyHeaders: false,
  // Bodyless byte-range reads use the PDF endpoint's own admission limits.
  skip: req => isProtectedMediaRead(req) || (isBodylessRead(req) &&
    /^\/special-issues\/pdf\/[a-f0-9-]{36}$/.test(req.path)),
  handler: (_req, res) => {
    res.set("Cache-Control", "no-store").status(429).json({ error: "Too many requests, please try again later." });
  },
});
app.use("/api", apiLimiter);
app.use("/api", csrfProtection);
// Apply the chat-specific body limit before the larger legacy parsers.
app.use("/api/ask", enforceMaintenanceMode, askRouter);

// Retain enough room for legacy requests that carry base64-encoded files.
const configuredBodyLimitMb = Number(
  process.env.REQUEST_BODY_LIMIT_MB || "5"
);
const requestBodyLimitMb = Number.isFinite(configuredBodyLimitMb)
  ? Math.min(Math.max(configuredBodyLimitMb, 1), 20)
  : 5;
const requestBodyLimit = `${requestBodyLimitMb}mb`;
app.use('/api/auth/mail-relay/claim', express.json({ limit: '2kb', inflate: false, type: () => true }));
app.use("/api", express.json({ limit: requestBodyLimit, inflate: false }));
app.use("/api", express.urlencoded({ extended: false, limit: requestBodyLimit, inflate: false }));

app.use("/api", enforceMaintenanceMode);

// Health check endpoint for load balancers and uptime monitoring
app.get("/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ ok: true });
});

const probeReadiness = cachedProbe(async () => {
  try {
    const [, pdfAvailable] = await Promise.all([
      pool.query("SELECT 1"),
      pdfConfig.enabled
        ? pdfProcessor.checkAvailability()
        : Promise.resolve(false),
    ]);

    if (pdfConfig.requiredForReadiness && !pdfAvailable) {
      return {
        ready: false,
        dependencies: {
          database: true,
          pdfProcessor: false,
        },
      };
    }

    return {
      ready: true,
      dependencies: {
        database: true,
        pdfProcessor: pdfAvailable,
      },
    };
  } catch {
    console.error("Readiness check failed");

    return { ready: false };
  }
});

app.get("/ready", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const result = await probeReadiness();
  res.status(result.ready ? 200 : 503).json(result);
});

if (process.env.NODE_ENV !== "production") {
  // Serve uploaded files from the local "uploads" directory in development
  app.use("/uploads", localUploadsMiddleware());
}

export { initializeDatabase } from "./config/db";

// Mount all versioned API routes
app.use("/api", routes);

app.use((_req, res) => {
  res.set("Cache-Control", "no-store").status(404).json({ error: "Not found" });
});

// Centralized error handler — must be the last middleware registered
app.use(errorHandler);

export default app;

