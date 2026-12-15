import db from "../../config/db";
import { rewriteManagedMediaUrl } from "../../storage/publication-media-path";
import { getArticles } from "../articles/article.service";
import type { AskSource } from "./ask.contract";

export type Story = AskSource & { status: string; content: string; revision: string };
export const candidateLimit = 8;

export async function search(terms: string, category?: string, semantic = true): Promise<string[]> {
  const filters = { status: "Published", page: 1, limit: candidateLimit };
  // Public search already handles keyword priority and semantic outages.
  try {
    const cards = await getArticles({
      ...filters, ...(category ? { category } : {}), search: terms, semantic: semantic && !!terms,
    });
    if (cards.length || !terms) return cards.map(card => card.slug);
  } catch (error) {
    // Only tolerate databases still missing the public search column.
    if (!(error instanceof Error && "code" in error && error.code === "42703" &&
      error.message.includes("search_vector"))) throw error;
  }
  // A multi-word full-text query requires every word. Recover partial matches
  // using only public headlines and excerpts, then check the body for evidence.
  const patterns = terms.split(" ").filter(word => word.length >= 3).slice(0, 8)
    .map(word => "%" + word.replace(/[\\%_]/g, "\\$&") + "%");
  if (!patterns.length) return [];
  const { rows } = await db.query<{ slug: string }>(
    `SELECT slug FROM articles
      WHERE lower(status::text) = 'published'
        AND (published_at IS NULL OR published_at <= now())
        AND (title ILIKE ANY($1::text[]) OR excerpt ILIKE ANY($1::text[]))
      ORDER BY published_at DESC NULLS LAST, created_at DESC, slug
      LIMIT $2`, [patterns, candidateLimit]);
  return rows.map(row => row.slug);
}

export async function load(slugs: string[]): Promise<Story[]> {
  if (!slugs.length) return [];
  // One fresh visibility check after any embedding request. Never load drafts,
  // staff identifiers, credits or the rest of the editor record.
  const { rows } = await db.query<Story & { truncated: boolean }>(
    `SELECT slug, title, category, status, image,
            COALESCE(published_at, created_at) AS "publishedAt",
            encode(sha256(convert_to(content, 'UTF8')), 'hex') AS revision,
            length(content) > 64000 AS truncated, left(content, 64000) AS content
       FROM articles
      WHERE slug = ANY($1::text[]) AND lower(status::text) = 'published'
        AND (published_at IS NULL OR published_at <= now())`,
    [slugs.slice(0, candidateLimit)]
  );
  return rows.map(row => ({
    ...row,
    // A cut paragraph can end before a qualification or denial.
    content: row.truncated ? completeBlocks(row.content) : row.content,
    publishedAt: new Date(row.publishedAt).toISOString(),
    image: rewriteManagedMediaUrl(row.image ?? ""),
  }));
}

function completeBlocks(html: string): string {
  let end = 0;
  for (const match of html.matchAll(/<\/(?:p|li|blockquote|div|h[1-6])>/gi)) {
    end = match.index! + match[0].length;
  }
  return html.slice(0, end);
}
