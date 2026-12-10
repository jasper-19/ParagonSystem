import { Server } from "socket.io";
import { Server as HttpServer, type IncomingMessage } from "http";
import { isIP } from "node:net";
import { ipKeyGenerator } from "express-rate-limit";
import { getAllowedOrigins, getRequestSecurityConfig, isAllowedOrigin } from "../config/security";
import { getAuthToken, verifyAuthToken } from "../security/auth-token";
import * as sessionRepository from "../modules/auth/session.repository";
import { authorizeLiveAdmin } from "../security/live-session";

let io: Server;

export const ADMIN_SOCKET_ROOM = "authenticated-admins";

function createHandshakeAdmission() {
  const { socketHandshakeLimit, trustedProxyHops } = getRequestSecurityConfig();
  const counts = new Map<string, number>();
  let windowEnd = 0;
  let reported = false;

  return (req: IncomingMessage): boolean => {
    const now = Date.now();
    if (now >= windowEnd) {
      counts.clear();
      windowEnd = now + 60_000;
      reported = false;
    }

    const forwardedHeader = req.headers["x-forwarded-for"];
    const forwarded = typeof forwardedHeader === "string" ? forwardedHeader.split(",") : undefined;
    const candidate = trustedProxyHops > 0 ? forwarded?.at(-trustedProxyHops)?.trim() : undefined;
    const address = candidate && isIP(candidate) ? candidate : req.socket.remoteAddress;
    const key = address && isIP(address) ? ipKeyGenerator(address) : "unknown";
    const count = counts.get(key);
    // Bound memory even during a burst from unrelated addresses.
    if ((count ?? 0) >= socketHandshakeLimit || (count === undefined && counts.size >= 10_000)) {
      if (!reported) {
        console.warn("[SOCKET_HANDSHAKE_RATE_LIMITED]");
        reported = true;
      }
      return false;
    }
    counts.set(key, (count ?? 0) + 1);
    return true;
  };
}

export function initializeSocket(server: HttpServer) {
  const admitHandshake = createHandshakeAdmission();
  io = new Server(server, {
    cors: {
      origin: getAllowedOrigins(),
      credentials: true,
      methods: ["GET", "POST"],
    },
    maxHttpBufferSize: 64 * 1024,
    perMessageDeflate: false,
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      // Anonymous non-browser subscribers are public only; cookie credentials
      // require a trusted browser origin even for WebSocket upgrades.
      const allowed = origin ? isAllowedOrigin(origin) : !req.headers.cookie;
      callback(null, allowed && admitHandshake(req));
    },
  });

  io.use(async (socket, next) => {
    const authToken = getAuthToken(socket.request);
    if (!authToken) {
      next();
      return;
    }

    // Cookie credentials are incidental to public readers on the same
    // connection. Invalid credentials never grant access to private events.
    const invalidCredentials = authToken.source === "bearer" ? new Error("Unauthorized") : undefined;
    try {
      const payload = verifyAuthToken(authToken.token);
      if (payload.role !== "admin") {
        next();
        return;
      }

      if (
        payload.sub !== "env-admin" &&
        !(await sessionRepository.validateAndTouchSession(
          payload.sub,
          payload.sid as string,
          payload,
          false
        ))
      ) {
        next(invalidCredentials);
        return;
      }

      socket.data["isAdmin"] = true;
      socket.data["authToken"] = authToken.token;
      next();
    } catch {
      next(invalidCredentials);
    }
  });

  io.on("connection", socket => {
    if (socket.data["isAdmin"] === true) {
      void socket.join(ADMIN_SOCKET_ROOM);
      let checking = false;
      const timer = setInterval(async () => {
        if (checking) return;
        checking = true;
        try {
          if (!await authorizeLiveAdmin(socket.data["authToken"])) socket.disconnect(true);
        } finally { checking = false; }
      }, 25_000);
      timer.unref();
      socket.on("disconnect", () => clearInterval(timer));
    }
  });

  return io;
}

export async function emitPrivateAdminEvent(event: string, payload?: unknown): Promise<void> {
  if (!io) return;
  await Promise.all([...io.sockets.sockets.values()].map(async socket => {
    if (socket.data["isAdmin"] !== true) return;
    if (await authorizeLiveAdmin(socket.data["authToken"])) {
      if (socket.connected) socket.emit(event, payload);
    } else socket.disconnect(true);
  }));
}

export function getIO(): Server {
  if (!io) {
    throw new Error("Socket.IO has not been initialized.");
  }

  return io;
}
