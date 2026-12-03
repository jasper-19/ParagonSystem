import { RequestHandler } from "express";
import { auditLog, auditRequestId } from "./activity-log.audit";
import { requestTargetViolation } from "../../middlewares/request-target";

const modules = new Map<string, string>(Object.entries({
  auth: "AUTH", users: "USERS", articles: "ARTICLES", applications: "APPLICATIONS",
  staff: "STAFF", "editorial-board": "EDITORIAL_BOARDS", "special-issues": "SPECIAL_ISSUES",
  media: "MEDIA", settings: "SYSTEM_SETTINGS", "activity-logs": "ACTIVITY_LOGS",
  notifications: "NOTIFICATIONS", colleges: "COLLEGES", dashboard: "DASHBOARD",
}));

const failureAuditLimit = 30;
const failureAuditConcurrency = 4;
let failureAuditWindowEnd = 0;
let failureAuditsInWindow = 0;
let failureAuditsInFlight = 0;
let suppressedFailureAudits = 0;

/** Register before guards; capture denials without recording credentials or raw URLs. */
export const auditRequestFailures: RequestHandler = (req, res, next) => {
  const apiRoute = /^\/api(?=\/|\?|$)(?:\/([^/?]+))?/i.exec(req.originalUrl);
  const module = modules.get(apiRoute?.[1]?.toLowerCase() ?? "") ?? "SYSTEM";
  if (apiRoute) auditRequestId(req);
  res.once("finish", () => {
    const status = res.statusCode;
    if (status < 400) return;
    const violation = requestTargetViolation(req);
    if (!apiRoute && !violation) return;
    const mutation = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
    const action = violation ? "REQUEST_TARGET_BLOCKED"
      : status === 401 ? "AUTHENTICATION_FAILED"
      : status === 403 ? "ACCESS_DENIED"
      : status === 429 ? "RATE_LIMITED"
      : mutation ? "REQUEST_FAILED" : undefined;
    if (!action) return;
    const now = Date.now();
    if (now >= failureAuditWindowEnd) {
      if (suppressedFailureAudits > 0) {
        console.warn("[AUDIT_REQUEST_FAILURES_SUPPRESSED]", { count: suppressedFailureAudits });
      }
      failureAuditWindowEnd = now + 1000;
      failureAuditsInWindow = 0;
      suppressedFailureAudits = 0;
    }
    if (failureAuditsInWindow >= failureAuditLimit || failureAuditsInFlight >= failureAuditConcurrency) {
      suppressedFailureAudits++;
      return;
    }
    failureAuditsInWindow++;
    failureAuditsInFlight++;
    void auditLog(req, action, module, `${req.method} ${module} request failed (${status})`, {
      outcome: "failure",
      omitUserAgent: true,
      suppressBroadcast: true,
      details: {
        method: req.method, status,
        ...(violation ? { reason: violation } : {}),
        ...(typeof req.route?.path === "string" ? { route: req.route.path } : {}),
      },
    }).finally(() => { failureAuditsInFlight--; });
  });
  next();
};
