import { Request, Response, NextFunction } from "express";
import { authenticate } from "./authenticate";

/**
 * Ensures the authenticated user has role=admin.
 * Assumes `authenticate` middleware already ran and set req.user.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (user.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }

  next();
}

export const adminOnly = [authenticate, requireAdmin];
