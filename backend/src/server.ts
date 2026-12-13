import dotenv from "dotenv";

// Load environment variables before any other imports resolve their env values
dotenv.config();

import http from "http";

import app from "./app";
import { initializeSocket } from "./realtime/socket";
import { initializeDatabase } from "./config/db";
import pool from "./config/db";
import { isRenderStaging, validateEnvironment } from "./config/env";
import { specialIssueUploadConfig } from "./config/special-issue-upload";
import { drainAuditLogs } from "./modules/activity-logs/activity-log.audit";
import { startEmbeddingWorker } from "./modules/articles/semantic-embeddings";
import { closeNotificationStreams } from "./modules/notifications/notification.service";
import { SupabasePrivatePdfStorage } from './storage/private-pdf-storage';
import { assertPrivatePdfAccessPolicy, pdfBucketName } from './storage/private-pdf-policy';
import { supabase } from './config/storage';
import { pdfConfig } from './config/pdf';
import { assertPublicationMediaStorage } from './storage/publication-media-storage';
import { assertAuthVersionSchema } from './security/auth-version';
import { assertGoogleEmailSchema } from './security/google-email-schema';

const PORT = Number(process.env.PORT) || 3000;
const SHUTDOWN_DEADLINE_MS = 25_000;
let shuttingDown = false;
let stopEmbeddingWorker: (() => Promise<void>) | undefined;

// Create a shared HTTP server for Express and Socket.IO
const server = http.createServer(app);

// Node's receive deadline must allow the bounded PDF upload window.
server.requestTimeout = specialIssueUploadConfig.receiveTimeoutMs;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 100;
server.maxRequestsPerSocket = 1_000;

server.on("clientError", (_error, socket) => {
  if (socket.writable) {
    socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    return;
  }

  socket.destroy();
});

// Initialize Socket.IO
const sockets = initializeSocket(server);

// Start server
async function startServer() {
  try {
    validateEnvironment();
    if (process.env.NODE_ENV === 'production') {
      if (isRenderStaging() && process.env.PARAGON_STAGE_PROVISION_PDF_BUCKET === 'true') {
        const bucket = pdfBucketName();
        const current = await supabase.storage.getBucket(bucket);
        if (!current.data && [current.error?.status, current.error?.statusCode].some(value => String(value) === '404')) {
          const created = await supabase.storage.createBucket(bucket, {
            public: false, allowedMimeTypes: ['application/pdf'], fileSizeLimit: pdfConfig.maxUploadBytes,
          });
          if (created.error) throw new Error('Could not provision staging PDF storage');
        }
      }
      await new SupabasePrivatePdfStorage().assertPrivate();
      await assertPrivatePdfAccessPolicy(pool);
      if (process.env.PARAGON_STAGE_MEDIA_PROBE) {
        const { runStagingMediaProbe } = await import('./storage/staging-media-probe');
        await runStagingMediaProbe();
      }
      await assertPublicationMediaStorage(pool);
    }
    await initializeDatabase();
    await assertAuthVersionSchema(pool);
    await assertGoogleEmailSchema(pool);

    if (shuttingDown) return;
    stopEmbeddingWorker = startEmbeddingWorker();
    server.listen(PORT, () => {
      console.log(
        `🚀 Server running on http://localhost:${PORT}`
      );
    });
  } catch (err) {
    if (shuttingDown) return;
    console.error(
      "Failed to initialize database:",
      err
    );

    process.exit(1);
  }
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down`);

  const deadline = setTimeout(() => {
    console.error("Server shutdown deadline exceeded");
    process.exit(1);
  }, SHUTDOWN_DEADLINE_MS);
  deadline.unref();

  try {
    try {
      closeNotificationStreams();
      // Socket.IO closes its transports and the attached HTTP server together.
      await sockets.close(error => {
        if (error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
          console.error("HTTP server shutdown failed:", error);
          process.exitCode = 1;
        }
      });
    } finally {
      await Promise.all([drainAuditLogs(), stopEmbeddingWorker?.()]).finally(() => pool.end());
    }
    clearTimeout(deadline);
  } catch (error) {
    console.error("Server shutdown failed:", error);
    process.exitCode = 1;
  }
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

void startServer();

