import { FilterXSS } from "xss";
import { z } from "zod";
import db from "../../config/db";

const model = "@cf/baai/bge-m3";
const responseSchema = z.object({
  success: z.literal(true),
  result: z.object({
    data: z.array(z.array(z.number().min(-1e10).max(1e10)).length(1024)
      .refine(vector => vector.some(value => value !== 0))),
  }),
});
const plainText = new FilterXSS({
  whiteList: {}, stripIgnoreTag: true, stripIgnoreTagBody: ["script", "style"],
});

// Per-process ceilings keep background work and reader queries from starving each other.
// Workers Free enforces the account-wide limit across instances and editorial features.
const limits = { documents: 128, queries: 1000 };
let usage = { day: 0, documents: 0, queries: 0 };
let pausedUntil = 0;

function remaining(kind: keyof typeof limits) {
  const today = Math.floor(Date.now() / 86_400_000);
  if (usage.day !== today) usage = { day: today, documents: 0, queries: 0 };
  return limits[kind] - usage[kind];
}

function credentials() {
  const account = process.env.ARTICLE_EXCERPT_WORKERS_FREE_ACCOUNT_ID?.trim();
  const token = process.env.ARTICLE_EXCERPT_WORKERS_AI_TOKEN?.trim();
  return account && /^[a-f0-9]{32}$/i.test(account) && token ? { account, token } : null;
}

async function embed(kind: keyof typeof limits, text: string[]): Promise<number[][] | null> {
  const auth = credentials();
  if (!auth || Date.now() < pausedUntil || remaining(kind) < text.length) return null;
  usage[kind] += text.length;
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${auth.account}/ai/run/${model}`, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${auth.token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(kind === "queries" ? 2000 : 10_000),
      body: JSON.stringify({ text }),
    });
    if (!response.ok) {
      if (response.status === 429) pausedUntil = Date.now() + 5 * 60_000;
      await response.body?.cancel();
      return null;
    }
    const result = responseSchema.safeParse(await response.json());
    if (!result.success || result.data.result.data.length !== text.length) return null;
    return result.data.result.data;
  } catch {
    return null;
  }
}

export async function queryEmbedding(text: string): Promise<number[] | null> {
  const query = text.trim();
  if (!query || query.length > 255) return null;
  const vectors = await embed("queries", [query]);
  return vectors?.[0] ?? null;
}

type Document = {
  article_id: string;
  revision: string;
  title: string;
  author: string;
  category: string;
  tags: string[] | null;
  excerpt: string | null;
  content: string;
};

function documentText(article: Document): string {
  const text = [article.title, article.author, article.category, article.tags?.join(" "),
    article.excerpt, article.content].filter(Boolean).join(" ");
  return plainText.process(text.replace(/<(?:br\b[^>]*|\/(?:p|li|blockquote|h[1-6]))>/gi, " "))
    .replace(/&(?:nbsp|#160);/gi, " ").replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ").trim().slice(0, 4000).replace(/[\uD800-\uDBFF]$/, "");
}

export async function indexPendingArticles(): Promise<void> {
  const limit = Math.min(4, remaining("documents"));
  if (!limit || !credentials() || Date.now() < pausedUntil) return;

  // Claim atomically and release the connection before inference. Failed or interrupted
  // batches become available again when the lease expires.
  const { rows } = await db.query<Document>(`
    WITH pending AS (
      SELECT article_id FROM paragon_internal.article_embeddings
      WHERE embedding IS NULL AND next_attempt_at <= now()
      ORDER BY next_attempt_at, article_id LIMIT $1 FOR UPDATE SKIP LOCKED
    )
    UPDATE paragon_internal.article_embeddings AS e
    SET next_attempt_at = now() + interval '5 minutes'
    FROM pending p JOIN public.articles a ON a.id = p.article_id
    WHERE e.article_id = p.article_id AND lower(a.status::text) = 'published'
    RETURNING e.article_id, e.revision, a.title, a.author, a.category, a.tags, a.excerpt, a.content
  `, [limit]);
  if (!rows.length) return;
  const vectors = await embed("documents", rows.map(documentText));
  if (!vectors) {
    console.warn("[ARTICLE_EMBEDDING_BATCH_UNAVAILABLE]");
    return;
  }
  const results = rows.map(({ article_id, revision }, i) => ({ article_id, revision, embedding: vectors[i] }));
  // A concurrent edit replaces the revision. Unpublishing removes the queue row.
  await db.query(`
    UPDATE paragon_internal.article_embeddings AS e SET embedding = r.embedding
    FROM jsonb_to_recordset($1::jsonb) AS r(article_id uuid, revision uuid, embedding real[])
    WHERE e.article_id = r.article_id AND e.revision = r.revision AND e.embedding IS NULL
  `, [JSON.stringify(results)]);
}

export function startEmbeddingWorker(): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let active: Promise<void>;
  function run() {
    active = indexPendingArticles()
      .catch(() => { console.warn("[ARTICLE_EMBEDDING_QUEUE_UNAVAILABLE]"); })
      .finally(() => {
        if (!stopped) timer = setTimeout(run, 60_000).unref();
      });
  }
  run();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await active;
  };
}
