import { createHash } from "node:crypto";
import db from "../../config/db";
import type { PoolClient } from "pg";
import { sanitizeArticleHtml } from "../../security/sanitize-html";
import type { transactionAuditLog } from '../activity-logs/activity-log.audit';

export type ArticleMutationAudit = (article: { id: string; title: string; slug: string; status: string }) =>
  ReturnType<typeof transactionAuditLog>;

export const ARTICLE_CREDIT_TYPES = [
  "author",
  "photo",
  "graphic",
  "illustration",
] as const;

export type CreateArticleRepositoryInput =
  Record<string, unknown> & {
    credits?: ArticleCreditInput[];
    creditTypes?: ArticleCreditType[];
  };

export type ArticleCreditType = (typeof ARTICLE_CREDIT_TYPES)[number];

export type ArticleCreditInput = {
  staffId: string | null;
  creditedName: string
  creditType: ArticleCreditType;
};

export type ArticleCredit = ArticleCreditInput & {
  id: string;
  articleId: string;
  createdAt: Date | string;
};

/** Maps a snake_case database row to a camelCase article object. */
function mapRow(row: any) {
  return {
    id: String(row.id),
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    seoDescription: row.seo_description ?? null,
    language: row.language ?? "mul",
    modifiedAt: row.content_modified_at ?? null,
    content: sanitizeArticleHtml(String(row.content ?? "")),
    image: row.image,

    author: row.author,
    photoby: row.photo_by ?? "",
    graphicby: row.graphic_by ?? "",
    // Keep the frontend/back-compat spelling (typo) for now.
    illusrationby: row.illustration_by ?? "",

    category: row.category,
    tags: row.tags ?? [],

    status: row.status,
    featured: row.featured,
    views: row.views,

    createdAt: row.created_at,
    publishedAt: row.published_at ?? undefined,
  };
}

function mapCardRow(row: any) {
  return {
    id: String(row.id),
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    image: row.image,
    author: row.author,
    photoby: row.photo_by ?? "",
    graphicby: row.graphic_by ?? "",
    illusrationby: row.illustration_by ?? "",
    category: row.category,
    tags: row.tags ?? [],
    status: row.status,
    featured: row.featured,
    views: row.views,
    createdAt: row.created_at,
    publishedAt: row.published_at ?? undefined,
  };
}

const articleCardColumns = `id, title, slug, excerpt, image, author, photo_by,
  graphic_by, illustration_by, category, tags, status, featured, views, created_at, published_at`;

function mapAdminRow(row: any): AdminArticleSummary {
  return {
    id: String(row.id),
    title: row.title,
    slug: row.slug,
    category: row.category,
    status: row.status,
    featured: row.featured,
    views: row.views,
    createdAt: row.created_at,
    publishedAt: row.published_at ?? undefined,
  };
}

function mapCreditRow(row: any): ArticleCredit {
  return {
    id: String(row.id),
    articleId: String(row.article_id),
    staffId: row.staff_id == null ? null : String(row.staff_id),
    creditedName: row.credited_name,
    creditType: row.credit_type as ArticleCreditType,
    createdAt: row.created_at,
  };
}

export function articleRevision(
  article: ReturnType<typeof mapRow> & { credits: ArticleCreditInput[] }
): string {
  const { views, modifiedAt, credits, ...editable } = article;
  const identities = credits
    .map(credit => JSON.stringify([credit.creditType, credit.staffId, credit.creditedName]))
    .sort();
  return createHash("sha256").update(JSON.stringify([editable, identities])).digest("hex");
}

async function insertArticleCredits(
  client: PoolClient,
  articleId: string,
  credits: ArticleCreditInput[]
): Promise<void> {
  if (!credits.length) {
    return;
  }

  const values: unknown[] = [];
  const placeholders: string[] = [];

  credits.forEach((credit, index) => {
    const offset = index * 4;

    placeholders.push(
      `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4})`
    );

    values.push(
      articleId,
      credit.staffId,
      credit.creditType,
      credit.creditedName.trim()
    );
  });

  await client.query(
    `INSERT INTO article_credits
      (
        article_id,
        staff_id,
        credit_type,
        credited_name
      )
     VALUES ${placeholders.join(", ")}`,
    values
  );
}

async function replaceArticleCredits(
  client: PoolClient,
  articleId: string,
  credits: ArticleCreditInput[],
  creditTypes: ArticleCreditType[]
): Promise<void> {
  await client.query(
    `DELETE FROM article_credits
     WHERE article_id = $1 AND credit_type = ANY($2)`,
    [articleId, creditTypes]
  );

  await insertArticleCredits(
    client,
    articleId,
    credits
  );
}

export type FindAllFilters = {
  status?: string;
  category?: string;
  featured?: boolean;
  search?: string;
  sort?: "latest" | "oldest" | "mostViewed";
  page?: number;
  limit?: number;
  tags?: string[];
};

export type AdminArticleSummary = {
  id: string;
  title: string;
  slug: string;
  category: string;
  status: string;
  featured: boolean;
  views: number;
  createdAt: Date | string;
  publishedAt?: Date | string;
};

export type PaginatedAdminArticles = {
  items: AdminArticleSummary[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

async function lockFeaturedWrites(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('articles_featured_limit'))");
}

async function enforceMaxFeaturedPublished(client: PoolClient, articleId: string): Promise<boolean> {
  // Keep the newest `max` featured+published articles featured, unfeature the rest.
  // Uses created_at as "added" time.
  const result = await client.query(
    `WITH to_unfeature AS (
      SELECT id
      FROM articles
      WHERE featured = true
        AND LOWER(status::text) = 'published'
      ORDER BY created_at DESC, id DESC
      OFFSET $1
    )
    UPDATE articles
    SET featured = false
    WHERE id IN (SELECT id FROM to_unfeature)
    RETURNING id`,
    [5]
  );
  return !result.rows.some(row => String(row.id) === articleId);
}

export async function findAll(filters: FindAllFilters = {}) {
  const where: string[] = [];
  const values: any[] = [];

  const push = (sqlWithQuestionMark: string, value: any) => {
    values.push(value);
    where.push(sqlWithQuestionMark.replace("?", `$${values.length}`));
  };

  // status/category are Postgres enums in this DB, so cast to text for comparisons.
  if (filters.status) push("LOWER(status::text) = LOWER(?)", filters.status);
  if (filters.category) push("LOWER(category::text) = LOWER(?)", filters.category);
  if (typeof filters.featured === "boolean") push("featured = ?", filters.featured);

  if (filters.search) {
    values.push(`%${filters.search}%`);
    const p = `$${values.length}`;
    where.push(`(title ILIKE ${p} OR excerpt ILIKE ${p} OR author ILIKE ${p})`);
  }

  if (filters.tags && filters.tags.length > 0) {
    values.push(filters.tags);
    const p = `$${values.length}`;
    // Any overlap with selected tags.
    where.push(`tags && ${p}::text[]`);
  }

  const page = Number.isFinite(filters.page) && (filters.page as number) > 0 ? (filters.page as number) : 1;
  const limit = Number.isFinite(filters.limit) && (filters.limit as number) > 0 ? Math.min(filters.limit as number, 100) : 50;
  const offset = (page - 1) * limit;

  let orderBy = "published_at DESC NULLS LAST, created_at DESC";
  switch (filters.sort) {
    case "oldest":
      orderBy = "created_at ASC";
      break;
    case "mostViewed":
      orderBy = "views DESC NULLS LAST, created_at DESC";
      break;
    case "latest":
    default:
      orderBy = "published_at DESC NULLS LAST, created_at DESC";
      break;
  }

  values.push(limit, offset);
  const limitParam = `$${values.length - 1}`;
  const offsetParam = `$${values.length}`;
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const result = await db.query(
    `SELECT *
     FROM articles
     ${whereSql}
     ORDER BY ${orderBy}
     LIMIT ${limitParam}
     OFFSET ${offsetParam}`,
    values
  );

  return result.rows.map(mapRow);
}

export async function findRelatedCards(
  article: { id: string; category: string; tags: string[] },
  limit: number
) {
  if (!article.tags.some(tag => tag?.trim())) {
    const cards = await findAllCards({
      status: "Published", category: article.category, sort: "latest", limit: limit + 1,
    });
    return cards.filter(card => card.id !== article.id).slice(0, limit);
  }

  // Normalize both sides in PostgreSQL so legacy casing and whitespace compare alike.
  const result = await db.query(
    `SELECT ${articleCardColumns}
     FROM articles
     CROSS JOIN LATERAL (
       SELECT count(DISTINCT lower(btrim(tag, E' \\t\\n\\r\\f\\013'))) AS shared_tags
       FROM unnest(articles.tags) AS candidate(tag)
       WHERE lower(btrim(tag, E' \\t\\n\\r\\f\\013')) IN (
         SELECT lower(btrim(source_tag, E' \\t\\n\\r\\f\\013'))
         FROM unnest($2::text[]) AS source(source_tag)
         WHERE btrim(source_tag, E' \\t\\n\\r\\f\\013') <> ''
       )
     ) AS matches
     WHERE LOWER(status::text) = 'published' AND id <> $1
       AND (shared_tags > 0 OR lower(category::text) = lower($3))
     ORDER BY shared_tags DESC, published_at DESC NULLS LAST, created_at DESC, id ASC
     LIMIT $4`,
    [article.id, article.tags, article.category, limit]
  );
  return result.rows.map(mapCardRow);
}

export async function findAllCards(filters: FindAllFilters = {}, embedding?: number[]) {
  const where: string[] = [];
  const values: any[] = [];

  const push = (sqlWithQuestionMark: string, value: any) => {
    values.push(value);
    where.push(sqlWithQuestionMark.replace("?", `$${values.length}`));
  };

  // status/category are Postgres enums in this DB, so cast to text for comparisons.
  if (filters.status) push("LOWER(status::text) = LOWER(?)", filters.status);
  if (filters.category) push("LOWER(category::text) = LOWER(?)", filters.category);
  if (typeof filters.featured === "boolean") push("featured = ?", filters.featured);

  const term = filters.search?.trim();
  let relevance = "";
  let semanticJoin = "";
  let keywordPriority = "";
  if (term && filters.status?.toLowerCase() === "published") {
    values.push(term);
    const query = `$${values.length}::text`;
    const keywords = `plainto_tsquery('simple', ${query})`;
    values.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`);
    const partial = `$${values.length}`;
    const match = `search_vector IS NOT NULL AND (search_vector @@ ${keywords}
      OR title ILIKE ${partial} OR excerpt ILIKE ${partial} OR author ILIKE ${partial})`;
    if (embedding) {
      values.push(embedding);
      semanticJoin = `LEFT JOIN public.article_semantic_matches($${values.length}::real[]) AS semantic
                      ON semantic.article_id = articles.id`;
      where.push(`((${match}) OR semantic.article_id IS NOT NULL)`);
      keywordPriority = `CASE WHEN ${match} THEN 0 ELSE 1 END, `;
      relevance = `CASE WHEN ${match} THEN ts_rank(search_vector, ${keywords}) ELSE semantic.similarity END DESC, `;
    } else {
      where.push(match);
      relevance = `(lower(title) = lower(${query})) DESC, ts_rank(search_vector, ${keywords}) DESC, `;
    }
  } else if (filters.search) {
    values.push(`%${filters.search}%`);
    const p = `$${values.length}`;
    where.push(`(title ILIKE ${p} OR excerpt ILIKE ${p} OR author ILIKE ${p})`);
  }

  if (filters.tags && filters.tags.length > 0) {
    values.push(filters.tags);
    const p = `$${values.length}`;
    // Any overlap with selected tags.
    where.push(`tags && ${p}::text[]`);
  }

  const page = Number.isFinite(filters.page) && (filters.page as number) > 0 ? (filters.page as number) : 1;
  const limit = Number.isFinite(filters.limit) && (filters.limit as number) > 0 ? Math.min(filters.limit as number, 100) : 50;
  const offset = (page - 1) * limit;

  let orderBy = "published_at DESC NULLS LAST, created_at DESC";
  switch (filters.sort) {
    case "oldest":
      orderBy = "created_at ASC";
      break;
    case "mostViewed":
      orderBy = "views DESC NULLS LAST, created_at DESC";
      break;
    case "latest":
    default:
      orderBy = "published_at DESC NULLS LAST, created_at DESC";
      break;
  }

  if (!filters.sort && relevance) orderBy = relevance + orderBy;
  orderBy = keywordPriority + orderBy;
  values.push(limit, offset);
  const limitParam = `$${values.length - 1}`;
  const offsetParam = `$${values.length}`;
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const result = await db.query(
    `SELECT ${articleCardColumns}
  FROM articles
     ${semanticJoin}
     ${whereSql}
     ORDER BY ${orderBy}, id ASC
     LIMIT ${limitParam}
     OFFSET ${offsetParam}`,
    values
  );

  return result.rows.map(mapCardRow);
}

export async function findAdminArticles(
  filters: FindAllFilters = {}
): Promise<PaginatedAdminArticles> {
  const where: string[] = [];
  const filterValues: unknown[] = [];

  const addCondition = (
    sqlWithPlaceholder: string,
    value: unknown
  ): void => {
    filterValues.push(value);

    where.push(
      sqlWithPlaceholder.replace(
        "?",
        `$${filterValues.length}`
      )
    );
  };

  if (filters.status) {
    addCondition(
      "status = ?",
      filters.status
    );
  }

  if (filters.category) {
    addCondition(
      "category = ?",
      filters.category
    );
  }

  if (
    typeof filters.featured === "boolean"
  ) {
    addCondition(
      "featured = ?",
      filters.featured
    );
  }

  if (filters.search?.trim()) {
    filterValues.push(
      `%${filters.search.trim()}%`
    );

    const searchParam =
      `$${filterValues.length}`;

    where.push(`
      (
        title ILIKE ${searchParam}
        OR slug ILIKE ${searchParam}
        OR author ILIKE ${searchParam}
        OR category::text ILIKE ${searchParam}
      )
    `);
  }

  if (
    filters.tags &&
    filters.tags.length > 0
  ) {
    filterValues.push(filters.tags);

    const tagsParam =
      `$${filterValues.length}`;

    where.push(
      `tags && ${tagsParam}::text[]`
    );
  }

  const page =
    Number.isFinite(filters.page) &&
    Number(filters.page) > 0
      ? Number(filters.page)
      : 1;

  const limit =
    Number.isFinite(filters.limit) &&
    Number(filters.limit) > 0
      ? Math.min(Number(filters.limit), 100)
      : 20;

  const offset = (page - 1) * limit;

  let orderBy =
    "published_at DESC NULLS LAST, created_at DESC, id DESC";

  switch (filters.sort) {
    case "oldest":
      orderBy =
        "created_at ASC, id ASC";
      break;

    case "mostViewed":
      orderBy =
        "views DESC NULLS LAST, created_at DESC, id DESC";
      break;

    case "latest":
    default:
      orderBy =
        "published_at DESC NULLS LAST, created_at DESC, id DESC";
      break;
  }

  const whereSql =
    where.length > 0
      ? `WHERE ${where.join(" AND ")}`
      : "";

  /*
   * Count and list queries share the same filters,
   * but the list query receives two additional
   * parameters for LIMIT and OFFSET.
   */
  const listValues = [
    ...filterValues,
    limit,
    offset,
  ];

  const limitParam =
    `$${filterValues.length + 1}`;

  const offsetParam =
    `$${filterValues.length + 2}`;

  const [countResult, listResult] =
    await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS total
         FROM articles
         ${whereSql}`,
        filterValues
      ),

      db.query(
        `SELECT
           id,
           title,
           slug,
           category,
           status,
           featured,
           views,
           created_at,
           published_at
         FROM articles
         ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ${limitParam}
         OFFSET ${offsetParam}`,
        listValues
      ),
    ]);

  const total =
    Number(countResult.rows[0]?.total ?? 0);

  return {
    items:
      listResult.rows.map(mapAdminRow),

    page,
    limit,
    total,

    totalPages:
      total === 0
        ? 0
        : Math.ceil(total / limit),
  };
}

export async function findBySlug(slug: string, includeUnpublished = false) {
  if (!slug) throw new Error("Missing slug");

  const result = await db.query(
    `SELECT *
     FROM articles
     WHERE slug = $1
       ${includeUnpublished ? '' : "AND LOWER(status::text) = 'published'"}`,
    [slug]
  );

  return result.rows.length > 0 ? mapRow(result.rows[0]) : null;
}

/** Small, public-only payload for unauthenticated social crawlers. */
export async function findPublicPreview(slug: string) {
  const result = await db.query(
    `SELECT title, slug, excerpt, image, status, published_at, seo_description, language, content_modified_at
     FROM articles
     WHERE slug = $1 AND LOWER(status::text) = 'published'`,
    [slug]
  );
  const row = result.rows[0];
  return row ? { title: row.title, slug: row.slug, excerpt: row.excerpt, image: row.image,
    status: row.status, publishedAt: row.published_at, seoDescription: row.seo_description ?? null,
    language: row.language ?? "mul", modifiedAt: row.content_modified_at ?? null } : null;
}

export async function findCreditsByArticleId(
  articleId: string,
  connection: Pick<PoolClient, "query"> = db
): Promise<ArticleCredit[]> {
  if (!articleId) {
    throw new Error("Missing article ID");
  }

  const result = await connection.query(
    `SELECT
       id,
       article_id,
       staff_id,
       credit_type,
       credited_name,
       created_at
     FROM article_credits
     WHERE article_id = $1
     ORDER BY
       CASE credit_type
         WHEN 'author' THEN 1
         WHEN 'photo' THEN 2
         WHEN 'graphic' THEN 3
         WHEN 'illustration' THEN 4
         ELSE 5
       END,
       created_at ASC`,
    [articleId]
  );

  return result.rows.map(mapCreditRow);
}

export async function findHomepageCategoryCards(limit: number) {
  const result = await db.query(
    `SELECT ${articleCardColumns} FROM (
       SELECT ${articleCardColumns}, row_number() OVER (
         PARTITION BY category ORDER BY published_at DESC NULLS LAST, created_at DESC, id ASC
       ) AS category_rank
       FROM articles WHERE LOWER(status::text) = 'published'
     ) ranked WHERE category_rank <= $1 ORDER BY category, category_rank`,
    [limit]
  );
  return result.rows.map(mapCardRow);
}

export async function findById(id: string) {
  if (!id) {
    throw new Error("Missing article ID");
  }

  const result = await db.query(
    `SELECT *
     FROM articles
     WHERE id = $1
     LIMIT 1`,
    [id]
  );

  if (!result.rows[0]) {
    return null;
  }

  return mapRow(result.rows[0]);
}

export async function findByIdWithCredits(id: string) {
  const article = await findById(id);

  if (!article) {
    return null;
  }

  const credits = await findCreditsByArticleId(id);

  return {
    ...article,
    credits,
  };
}

export async function create(data: unknown, audit?: ArticleMutationAudit) {
  if (!data) {
    throw new Error("Article data is missing");
  }

  const d = data as CreateArticleRepositoryInput;
  const credits = Array.isArray(d.credits)
    ? d.credits
    : [];

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const isFeaturedPublished = d.featured === true && d.status === "Published";
    if (isFeaturedPublished) {
      await lockFeaturedWrites(client);
    }
    const result = await client.query(
      `INSERT INTO articles
      (
        title,
        slug,
        excerpt,
        content,
        image,
        author,
        photo_by,
        graphic_by,
        illustration_by,
        category,
        tags,
        status,
        featured,
        published_at, seo_description, language
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13, $14, $15, $16
      )
      RETURNING *`,
      [
        d.title,
        d.slug,
        d.excerpt,
        d.content,
        d.image,
        d.author,
        d.photoby ?? null,
        d.graphicby ?? null,
        d.illusrationby ??
          d.illustrationby ??
          null,
        d.category,
        d.tags ?? [],
        d.status,
        d.featured ?? false,
        String(d.status ?? "").toLowerCase() ===
        "published"
          ? new Date()
          : null,
        d.seoDescription || null,
        d.language ?? "mul",
      ]
    );

    const createdRow = result.rows[0];

    if (!createdRow) {
      throw new Error(
        "Article could not be created"
      );
    }

    await insertArticleCredits(
      client,
      String(createdRow.id),
      credits
    );

    const created = mapRow(createdRow);

    if (isFeaturedPublished) {
      created.featured = await enforceMaxFeaturedPublished(client, created.id);
    }
    const afterCommit = await audit?.(created)(client);
    await client.query("COMMIT");
    void afterCommit?.();

    return {
      ...created,
      credits: credits.map(credit => ({
        articleId: created.id,
        staffId: credit.staffId,
        creditedName: credit.creditedName,
        creditType: credit.creditType,
      })),
    };
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      throw Object.assign(new Error("This article URL is already reserved. Choose a different slug."), { statusCode: 409 });
    }

    console.error(
      "Error creating article:",
      error
    );

    throw error;
  } finally {
    client.release();
  }
}

export async function update(
  id: string,
  d: CreateArticleRepositoryInput,
  expectedRevision?: string,
  audit?: ArticleMutationAudit
) {
  if (!id) {
    throw new Error("Missing article ID");
  }
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await lockFeaturedWrites(client);
    const currentResult = await client.query("SELECT * FROM articles WHERE id = $1 FOR UPDATE", [id]);
    if (!currentResult.rows[0]) {
      throw Object.assign(new Error("Article not found"), { statusCode: 404 });
    }
    const current = mapRow(currentResult.rows[0]);
    let credits = await findCreditsByArticleId(id, client);
    if (expectedRevision !== undefined && expectedRevision !== articleRevision({ ...current, credits })) {
      throw Object.assign(new Error("This article changed. Reload it before saving again."), { statusCode: 409 });
    }
    const result = await client.query(
      `UPDATE articles
       SET
         title = COALESCE($1, title),
         slug = COALESCE($2, slug),
         excerpt = COALESCE($3, excerpt),
         content = COALESCE($4, content),
         image = COALESCE($5, image),
         author = COALESCE($6, author),
         photo_by = COALESCE($7, photo_by),
         graphic_by = COALESCE($8, graphic_by),
         illustration_by = COALESCE($9, illustration_by),
         category = COALESCE($10, category),
         tags = COALESCE($11, tags),
         status = COALESCE($12, status),
         featured = COALESCE($13, featured),
         seo_description = CASE WHEN $15::boolean THEN $16 ELSE seo_description END,
         language = COALESCE($17, language),
         published_at = CASE WHEN COALESCE($12, status) = 'Published'
           THEN COALESCE(published_at, NOW()) ELSE published_at END
       WHERE id = $14
       RETURNING *`,
      [
        d.title,
        d.slug,
        d.excerpt,
        d.content,
        d.image,
        d.author,
        d.photoby ?? null,
        d.graphicby ?? null,
        d.illusrationby ??
          d.illustrationby ??
          null,
        d.category,
        d.tags,
        d.status,
        d.featured,
        id,
        Object.prototype.hasOwnProperty.call(d, "seoDescription"),
        d.seoDescription || null,
        d.language ?? null,
      ]
    );
    if (d.credits !== undefined && d.creditTypes?.length) {
      await replaceArticleCredits(client, id, d.credits, d.creditTypes);
      credits = await findCreditsByArticleId(id, client);
    }
    const updated = mapRow(result.rows[0]);
    if (updated.featured && updated.status === "Published") {
      updated.featured = await enforceMaxFeaturedPublished(client, id);
    }
    const article = { ...updated, credits };
    const revision = articleRevision(article);
    const afterCommit = await audit?.(article)(client);
    await client.query("COMMIT");
    void afterCommit?.();
    return { ...article, revision };
  } catch (error) {
    await client.query("ROLLBACK");
    if ((error as { code?: string }).code === "23505") {
      throw Object.assign(new Error("This article URL is already reserved. Choose a different slug."), { statusCode: 409 });
    }

    console.error(
      "Error updating article:",
      error
    );
    throw error;
  } finally {
    client.release();
  }
}

export async function publish(id: string, expectedRevision?: string, audit?: ArticleMutationAudit) {
  return update(id, { status: "Published" }, expectedRevision, audit);
}

export async function archive(id: string, audit?: ArticleMutationAudit) {
  return update(id, { status: "Archived" }, undefined, audit);
}

export async function incrementViews(slug: string) {
  if (!slug) throw new Error("Missing article slug");

  try {
    await db.query(
      `UPDATE articles
       SET views = views + 1
       WHERE slug = $1`,
      [slug]
    );
  } catch (error) {
    console.error("Error incrementing article views:", error);
    throw error;
  }
}

export async function remove(id: string, audit?: ReturnType<typeof transactionAuditLog>) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query('DELETE FROM articles WHERE id = $1 RETURNING id', [id]);
    const afterCommit = result.rowCount ? await audit?.(client) : undefined;
    await client.query('COMMIT');
    void afterCommit?.();
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function findCategories(): Promise<string[]> {
  const result = await db.query(
    `
    SELECT DISTINCT category
    FROM articles
    WHERE LOWER(status::text) = 'published'
    ORDER BY category
    `
  );

  return result.rows.map((row) => row.category);
}

export async function findTags(): Promise<string[]> {
  const result = await db.query(
    `
    SELECT DISTINCT UNNEST(tags) AS tag
    FROM articles
    WHERE LOWER(status::text) = 'published'
    ORDER BY tag
    `
  );

    return result.rows.map(r => r.tag);
}

export async function getDashboardSummary() {
  const [
    totals,
    recent,
  ] = await Promise.all([
    db.query(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE LOWER(status::text) = 'published') AS published,
        COUNT(*) FILTER (WHERE LOWER(status::text) = 'draft') AS drafts,
        COUNT(*) FILTER (WHERE LOWER(status::text) = 'archived') AS archived
      FROM articles
    `),

    db.query(`
      SELECT
        id,
        title,
        slug,
        excerpt,
        image,
        author,
        photo_by,
        graphic_by,
        illustration_by,
        category,
        tags,
        status,
        featured,
        views,
        created_at,
        published_at
      FROM articles
      ORDER BY created_at DESC
      LIMIT 5
    `),
  ]);

  return {
    total: Number(totals.rows[0].total),
    published: Number(totals.rows[0].published),
    drafts: Number(totals.rows[0].drafts),
    archived: Number(totals.rows[0].archived),
    recent: recent.rows.map(mapCardRow),
  };
}

export async function getPublishedCountsByDate(start: Date, end: Date) {
  const result = await db.query(`
    SELECT
      to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
      COUNT(*) AS count
    FROM articles
    WHERE published_at >= $1 AND published_at < $2
      AND LOWER(status::text) = 'published'
    GROUP BY 1
    ORDER BY date ASC
  `, [start.toISOString(), end.toISOString()]);

  return result.rows.map(row => ({
    date: row.date,
    count: Number(row.count),
  }));
}

export async function findBySlugWithCredits(
  slug: string,
  includeUnpublished = false
) {
  const article = await findBySlug(slug, includeUnpublished);

  if (!article) {
    return null;
  }

  const credits = await findCreditsByArticleId(
    article.id
  );

  return {
    ...article,
    credits,
  };
}
