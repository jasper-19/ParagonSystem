import { json, Router, type Request, type RequestHandler, type Response } from "express";
import { readAskConfig } from "./ask.config";
import { askRequest, type AskResponse } from "./ask.contract";
import { generateValidatedAnswer, keywordFallback } from "./ask.validation";
import { createHmac, randomUUID } from "node:crypto";
import { ipKeyGenerator } from "express-rate-limit";
import { z } from "zod";
import { cacheKey, readCached } from "./ask.cache";
import { takeVisit, reserveNeurons, recordMetric } from "./ask.usage";
import type { AskRequest } from "./ask.contract";

const parseJson = json({ limit: "16kb", inflate: false });
const invalid = (res: Response<AskResponse>) =>
  res.status(400).json({ code: "invalid_request", error: "Invalid question or conversation context." });

const readBody: RequestHandler = (req, res: Response<AskResponse>, next) => {
  res.set("Cache-Control", "no-store");
  if (req.originalUrl.includes("?")) {
    invalid(res);
    return;
  }
  if (!req.is("application/json")) {
    res.status(415).json({ code: "unsupported_media", error: "Expected JSON." });
    return;
  }
  // Parser errors may carry the raw body. Never forward those to logging.
  parseJson(req, res, (error?: { status?: number }) => {
    if (!error) return next();
    if (error.status === 413) {
      res.status(413).json({ code: "too_large", error: "Request exceeds 16 KB." });
    } else if (error.status === 415) {
      res.status(415).json({ code: "unsupported_media", error: "Unsupported encoding." });
    } else {
      invalid(res);
    }
  });
};

function generationAllowed(req: Request, enabled: boolean) {
  if (!enabled) return false;
  if (process.env.NODE_ENV === "production") return process.env.RENDER === "true";
  if (process.env.NODE_ENV !== "development" || process.env.RENDER || process.env.RENDER_SERVICE_ID) return false;
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return false;
  if (Object.keys(req.headers).some(key => /^(?:forwarded$|x-forwarded-|x-real-ip$|via$|cf-)/.test(key))) return false;
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
  const origin = req.get("origin");
  return localHost.test(req.get("host") ?? "") &&
    (origin === undefined || (/^https?:\/\//i.test(origin) && localHost.test(origin.replace(/^https?:\/\//i, ""))));
}

const services = { takeVisit, reserveNeurons, recordMetric, readCached, generateValidatedAnswer, keywordFallback };
type Metric = Parameters<typeof recordMetric>[0];

function visitorKey(req: Request) {
  const secret = process.env.JWT_SECRET;
  if (!req.ip || !secret || Buffer.byteLength(secret) < 32) return undefined;
  // Separate browsers behind campus NAT without persistent device storage.
  return createHmac("sha256", secret).update(JSON.stringify([
    "paragon:ask:visitor:v1", new Date().toISOString().slice(0, 10),
    ipKeyGenerator(req.ip), (req.get("user-agent") ?? "").slice(0, 256),
  ])).digest("hex");
}

const rating = z.strictObject({ token: z.uuid(), rating: z.enum(["up", "down"]) });

export function createAskRouter(deps = services) {
  const router = Router();
  const votes = new Map<string, number>();
  function metric(name: Metric) {
    // Aggregate telemetry must never turn a valid answer into a failure.
    void deps.recordMetric(name).catch(() => undefined);
  }

  async function answer(req: Request, input: AskRequest, signal: AbortSignal): Promise<AskResponse> {
    const config = readAskConfig();
    const fallback = () => deps.keywordFallback(input, signal);
    const visitor = visitorKey(req);
    if (!visitor) return fallback();
    try {
      if (!await deps.takeVisit(visitor, config)) {
        return { code: "rate_limited", error: "Too many questions. Please try again later." };
      }
    } catch {
      // Missing migration or quota store outage: no embeddings or generation.
      return fallback();
    }
    signal.throwIfAborted();
    if (!generationAllowed(req, config.enabled)) return fallback();
    const key = cacheKey(input, config.model);
    if (key) {
      const hit = await deps.readCached(key);
      if (hit?.code === "answered") {
        metric("cached");
        return hit;
      }
    }
    if (!process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN?.trim() ||
        !/^[a-f0-9]{32}$/i.test(process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID?.trim() ?? "")) {
      return fallback();
    }
    const reserve = async (amount: number) => {
      signal.throwIfAborted();
      try {
        if (await deps.reserveNeurons(amount, config.dailyNeurons)) return true;
        metric("budget_exhausted");
      } catch {
        // A reservation without confirmation cannot authorize a provider call.
      }
      return false;
    };
    // BGE-M3: at most one 255-character query, 1,075 neurons per million tokens.
    if (!await reserve(2)) return fallback();
    const result = await deps.generateValidatedAnswer(input, signal, key ?? undefined, reserve,
      () => metric("provider_error"));
    return result.code === "unavailable" ? fallback() : result;
  }

  router.post("/feedback", readBody, (req, res) => {
    const parsed = rating.safeParse(req.body);
    if (!parsed.success) {
      invalid(res);
      return;
    }
    const { token, rating: vote } = parsed.data;
    const expires = votes.get(token);
    if (votes.delete(token) && expires && expires > Date.now()) {
      metric(vote === "up" ? "helpful" : "unhelpful");
    }
    res.status(204).end();
  });
  router.post("/", readBody, async (req, res: Response<AskResponse>) => {
    const parsed = askRequest.safeParse(req.body);
    if (!parsed.success) {
      invalid(res);
      return;
    }
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    try {
      if (res.destroyed) return;
      metric("request");
      let result = await answer(req, parsed.data, controller.signal);
      if (res.destroyed) return;
      if (result.code === "answered") {
        const feedbackToken = randomUUID();
        if (votes.size >= 4096) votes.delete(votes.keys().next().value!);
        votes.set(feedbackToken, Date.now() + 30 * 60_000);
        result = { ...result, feedbackToken };
      }
      if (result.code === "answered" || result.code === "insufficient" || result.code === "fallback" ||
          result.code === "unavailable" || result.code === "rate_limited") metric(result.code);
      const status = result.code === "unavailable" ? 503 : result.code === "rate_limited" ? 429 : 200;
      res.status(status).json(result);
    } catch {
      if (!res.destroyed) {
        metric("unavailable");
        res.status(503).json({ code: "unavailable", error: "Ask PARAGON is unavailable." });
      }
    } finally {
      res.off("close", cancel);
    }
  });
  router.all("/", (_req, res) => {
    res.set({ Allow: "POST", "Cache-Control": "no-store" })
      .status(405).json({ error: "Method not allowed" });
  });
  router.use((_req, res) => {
    res.set("Cache-Control", "no-store").status(404).json({ error: "Not found" });
  });
  return router;
}

export const askRouter = createAskRouter();
