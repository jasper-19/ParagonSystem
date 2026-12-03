import { Router } from "express";
import rateLimit from "express-rate-limit";
import * as controller from "./special-issue.controller";
import {
  validate,
  validateParams,
  validateQuery,
} from "../../middlewares/validate";
import { adminOnly } from "../../middlewares/requireAdmin";
import { idParamSchema } from "../../schemas/common.schema";
import {
  updateIssueSchema,
  updateIssueStatusSchema,
  specialIssueListQuerySchema,
} from "./special-issue.schema";
import {
  parseSpecialIssuePdfUpload,
  admitSpecialIssueUpload,
  requireSpecialIssuePdf,
  validateSpecialIssueCreateRequest,
} from "./special-issue-upload.middleware";
import { pdfConfig } from "../../config/pdf";
import { createPrivatePdfHandler } from './private-pdf.controller';

import { sitemapHandler, sitemapCountHandler } from "../articles/article-seo";

const router = Router();
router.get("/sitemap/count", sitemapCountHandler("special_issues"));
router.get("/sitemap/page", sitemapHandler("special_issues"));

/** PUBLIC */
const pdfReadLimiter = rateLimit({
  windowMs: 60_000, max: 180, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many PDF requests. Please try again later.' },
});
router.get('/pdf/:id', (_req, res, next) => { res.set({ 'Cache-Control': 'no-store, private', 'X-Robots-Tag': 'noindex' }); next(); },
  pdfReadLimiter, createPrivatePdfHandler());

router.get(
  "/",
  validateQuery(specialIssueListQuerySchema),
  controller.getIssues
);

router.get(
  "/type/:type",
  validateQuery(specialIssueListQuerySchema),
  controller.getIssuesByType
);

router.get(
  "/admin",
  adminOnly,
  validateQuery(specialIssueListQuerySchema),
  controller.getAdminIssues
);

router.get(
  "/admin/:slug",
  adminOnly,
  controller.getAdminIssueBySlug
);

router.get("/:slug", controller.getIssueBySlug);

/** ADMIN */

// Operational pause covers administrators too; public reads remain available.
const issueMutation: import('express').RequestHandler = (_req, res, next) => {
  if (process.env.SPECIAL_ISSUE_MUTATIONS_PAUSED === 'true') {
    res.set({ 'Cache-Control': 'no-store', 'Retry-After': '120' });
    res.status(503).json({ error: 'Special Issue updates are temporarily paused for maintenance' });
    return;
  }
  next();
};

const specialIssueUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: pdfConfig.uploadRateLimitPer15Minutes,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "Too many Special Issue upload attempts. Please try again later.",
  },
});

router.post(
  "/",
  adminOnly,
  issueMutation,
  specialIssueUploadLimiter,
  admitSpecialIssueUpload,
  parseSpecialIssuePdfUpload,
  validateSpecialIssueCreateRequest,
  controller.createIssue
);

router.patch(
  "/:id/pdf",
  adminOnly,
  issueMutation,
  validateParams(idParamSchema),
  specialIssueUploadLimiter,
  admitSpecialIssueUpload,
  parseSpecialIssuePdfUpload,
  requireSpecialIssuePdf,
  controller.replaceIssuePdf
);

router.patch(
  "/:id",
  adminOnly,
  issueMutation,
  validateParams(idParamSchema),
  validate(updateIssueSchema),
  controller.updateIssue
);

router.patch(
  "/:id/status",
  adminOnly,
  issueMutation,
  validateParams(idParamSchema),
  validate(updateIssueStatusSchema),
  controller.updateIssueStatus
);

router.delete("/:id", adminOnly, issueMutation, validateParams(idParamSchema), controller.deleteIssue);

export default router;
