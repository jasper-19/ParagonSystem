import type { RequestHandler } from "express";

export type RequestTargetViolation = "invalid_path" | "path_traversal" | "sensitive_file";

const violations = new WeakMap<object, RequestTargetViolation>();
export const requestTargetViolation = (request: object) => violations.get(request);

// Inspect the path before routing. Queries and bodies are handled by the
// endpoint's schema, parameterized SQL and content sanitizer.
function inspectTarget(target: string): RequestTargetViolation | undefined {
  const path = target.split("?", 1)[0]!;
  if (!path.startsWith("/") || path.startsWith("//")) return "invalid_path";

  for (const segment of path.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return "invalid_path";
    }
    if (/[\u0000-\u001f\u007f]/.test(decoded)) return "invalid_path";
    if (decoded === "." || decoded === ".." || /[/\\]/.test(decoded)) return "path_traversal";
    if (/^(?:\.env(?:\..*)?|\.git|\.svn|\.hg|\.npmrc|\.aws|\.ssh|\.htaccess|\.htpasswd|wp-config\.php)$/i.test(decoded)) {
      return "sensitive_file";
    }
  }
  return undefined;
}

export const protectRequestTarget: RequestHandler = (req, res, next) => {
  const violation = inspectTarget(req.originalUrl);
  if (!violation) {
    next();
    return;
  }
  violations.set(req, violation);
  res.set("Cache-Control", "no-store").status(404).json({ error: "Not found" });
};
