import { Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import * as controller from "./article.controller";
import { validate, validateParams } from "../../middlewares/validate";
import { authenticate } from "../../middlewares/authenticate";
import { requireAdmin } from "../../middlewares/requireAdmin";
import {
  createArticleSchema,
  updateArticleSchema,
  publishArticleSchema,
} from "./article.schema";
import { publicCache } from "../../middlewares/cache";
import { idParamSchema } from "../../schemas/common.schema";
import { asyncHandler } from "../../utils/asyncHandler";
import { editorialSuggestionSchema, getEditorialSource, suggestArticleExcerpt, suggestClassification, suggestEditorial } from "./article-excerpt";

import { sitemapHandler, sitemapCountHandler, resolveArticleSlug } from "./article-seo";

const router = Router();
router.get("/sitemap/count", sitemapCountHandler("articles"));
router.get("/sitemap/page", sitemapHandler("articles"));
router.get("/:slug/resolve", resolveArticleSlug);
const noStore: import('express').RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * Rate limiter for article view counting
 * Prevents bots from inflating views.
 */
const viewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for article creation
 * Prevents admin abuse or accidental spam.
 */
const createLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * PUBLIC ROUTES
 * These are accessible without authentication.
 */

// Share a per-IP allowance across both search interfaces. Excess requests
// still receive normal keyword results.
const semanticLimiter = rateLimit({
  windowMs: 60_000,
  limit: 12,
  skip: req => req.query.semantic !== "true" || !req.query.search,
  legacyHeaders: false,
  standardHeaders: false,
  handler: (_req, res, next) => {
    res.locals.keywordOnly = true;
    next();
  },
});

// GET /api/articles
router.get("/", publicCache(300), semanticLimiter, controller.getArticles);

// GET /api/articles/admin
router.get("/admin", authenticate, requireAdmin, controller.getAdminArticles);
router.get('/admin/by-slug/:slug', authenticate, requireAdmin, noStore, controller.getEditorArticleBySlug);

// GET /api/articles/admin/:id
router.get(
  "/admin/:id",
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  controller.getAdminArticleDetail
);

// GET /api/articles/homepage-feed
router.get("/homepage-feed", publicCache(300), controller.getHomepageFeed);

// GET /api/articles/category-feed
router.get("/category-feed", publicCache(300), semanticLimiter, controller.getCategoryPageFeed);

// GET /api/articles/search-feed
router.get("/search-feed", publicCache(300), controller.getSearchFeed);

// GET /api/articles/category/:category
router.get("/category/:category", publicCache(300), controller.getArticlesByCategory);

// GET /api/articles/categories
router.get("/categories", publicCache(3600), controller.getCategories);

// GET /api/articles/tags
router.get("/tags", publicCache(3600), controller.getTags);

// GET /api/articles/:slug/feed
router.get("/:slug/preview", noStore, controller.getArticlePreview);
router.get("/:slug/feed", noStore, controller.getArticleFeed);

// GET /api/articles/:slug
router.get("/:slug", noStore, controller.getArticleBySlug);

// PATCH /api/articles/:slug/views
router.patch("/:slug/views", viewLimiter, controller.incrementArticleViews);


/**
 * ADMIN ROUTES
 * Require authentication.
 */

// POST /api/articles
router.post(
  "/",
  authenticate,
  requireAdmin,
  createLimiter,
  validate(createArticleSchema),
  controller.createArticle
);

// POST /api/articles/:id/excerpt-suggestion
router.post(
  "/:id/excerpt-suggestion",
  noStore,
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  asyncHandler(async (req, res) => {
    res.json(await suggestArticleExcerpt(String(req.params.id)));
  })
);

router.get(
  "/:id/editorial-source",
  noStore,
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  asyncHandler(async (req, res) => {
    res.json(await getEditorialSource(String(req.params.id)));
  })
);

router.post(
  "/:id/editorial-suggestion",
  noStore,
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validate(editorialSuggestionSchema),
  asyncHandler(async (req, res) => {
    res.json(await suggestEditorial(String(req.params.id), req.body));
  })
);

router.post(
  "/:id/classification-suggestion",
  noStore,
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validate(z.strictObject({})),
  asyncHandler(async (req, res) => {
    res.json(await suggestClassification(String(req.params.id)));
  })
);

// PATCH /api/articles/:id
router.patch(
  "/:id",
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validate(updateArticleSchema),
  controller.updateArticle
);

// PATCH /api/articles/:id/publish
router.patch(
  "/:id/publish",
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  validate(publishArticleSchema),
  controller.publishArticle
);

// PATCH /api/articles/:id/archive
router.patch(
  "/:id/archive",
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  controller.archiveArticle
);

// DELETE /api/articles/:id
router.delete(
  "/:id",
  authenticate,
  requireAdmin,
  validateParams(idParamSchema),
  controller.deleteArticle
);

export default router;
