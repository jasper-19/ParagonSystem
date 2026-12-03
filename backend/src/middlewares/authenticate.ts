import { Request, Response, NextFunction } from "express";
import * as sessionRepository from "../modules/auth/session.repository";
import {
  AuthTokenPayload,
  getAuthToken,
  verifyAuthToken,
} from "../security/auth-token";

declare global {
  namespace Express {
    interface Request {
      user?: AuthTokenPayload;
    }
  }
}

/**
 * Verifies the bearer or cookie credential and its active server-side session.
 * Attaches the authorized identity to req.user on success.
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  return authenticateSession(req, res, next, true);
}

/** Background notification reads validate sessions without extending idle time. */
export async function authenticatePassive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  return authenticateSession(req, res, next, false);
}

async function authenticateSession(
  req: Request,
  res: Response,
  next: NextFunction,
  touchSession: boolean
): Promise<void> {
  res.set({
    "Cache-Control": "no-store, private",
    Expires: "0",
    Pragma: "no-cache",
  });

  const authToken = getAuthToken(req);

  if (!authToken) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  let payload: AuthTokenPayload;
  try {
    payload = verifyAuthToken(authToken.token);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("JWT_SECRET")) {
      next(new Error("Authentication configuration error"));
      return;
    }
    res.status(401).json({ error: "Invalid or expired token" });
    return;
  }

  if (payload.sub !== "env-admin") {
    let active: boolean;
    try {
      active = await sessionRepository.validateAndTouchSession(
        payload.sub,
        payload.sid as string,
        payload,
        touchSession
      );
    } catch {
      next(Object.assign(new Error("Session verification unavailable"), { statusCode: 503 }));
      return;
    }

    if (!active) {
      res.status(401).json({ error: "Invalid or expired token" });
      return;
    }
  }

  req.user = payload;
  next();
}
