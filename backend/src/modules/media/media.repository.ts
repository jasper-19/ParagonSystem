import db from "../../config/db";
import { MediaType } from "./media.schema";
import { mediaStoragePaths } from "./media-storage-paths";
import { sanitizeArticleHtml } from '../../security/sanitize-html';
import { isManagedMediaObject, mediaDeliveryMode, mediaPublicationUrls } from '../../storage/publication-media-path';

type MediaRow = {
  id: string;
  file_name: string;
  disk_name: string;
  storage_path: string;
  file_type: MediaType;
  mime_type: string;
  size: number;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  caption: string | null;
  tags: string[] | null;
  created_at: string;
  updated_at: string | null;
};

function getApiBaseUrl(): string {
  return (process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, '');
}

function buildMediaFileUrl(id: string): string {
  return `${getApiBaseUrl()}/api/media/${id}/file`;
}

const MEDIA_SELECT_COLUMNS = `
  m.id,
  m.file_name,
  m.disk_name,
  m.storage_path,
  m.file_type,
  m.mime_type,
  m.size,
  m.width,
  m.height,
  m.alt_text,
  m.caption,
  m.tags,
  m.created_at,
  m.updated_at
`;

function mapRow(row: MediaRow) {
  return {
    id: String(row.id),
    fileName: row.file_name,
    filePath: row.storage_path,
    fileUrl: buildMediaFileUrl(String(row.id)),
    fileType: row.file_type,
    mimeType: row.mime_type,
    size: Number(row.size),
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    altText: row.alt_text ?? undefined,
    caption: row.caption ?? undefined,
    tags: row.tags ?? [],
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? undefined,
  };
}

export type FindAllFilters = {
  search?: string;
  type?: MediaType;
  page?: number;
  limit?: number;
};

export async function findAll(
  filters: FindAllFilters = {}
) {
  const where: string[] = [];
  const values: unknown[] = [];

  /*
   * $1 is reserved for baseUrl in both SQL queries.
   * Dynamic filters therefore begin at $2.
   */
  const push = (
    expression: string,
    value: unknown
  ): void => {
    values.push(value);

    const parameterIndex =
      values.length + 1;

    where.push(
      expression.replace(
        "?",
        `$${parameterIndex}`
      )
    );
  };

  if (filters.search?.trim()) {
    const searchValue = `%${filters.search.trim()}%`;

    values.push(searchValue);

    const parameterIndex = values.length + 1;

    where.push(`
      (
        m.file_name ILIKE $${parameterIndex}
        OR m.mime_type ILIKE $${parameterIndex}
        OR COALESCE(m.alt_text, '') ILIKE $${parameterIndex}
        OR COALESCE(m.caption, '') ILIKE $${parameterIndex}
        OR EXISTS (
          SELECT 1
          FROM unnest(COALESCE(m.tags, ARRAY[]::text[])) AS tag
          WHERE tag ILIKE $${parameterIndex}
        )
      )
    `);
  }

  if (filters.type) {
    push(
      `m.file_type = ?::media_type`,
      filters.type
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
      ? Math.min(
          Number(filters.limit),
          200
        )
      : 50;

  const offset =
    (page - 1) * limit;

  const baseUrl = getApiBaseUrl();

  const filterSql =
    where.length > 0
      ? `AND ${where.join(" AND ")}`
      : "";

  const countValues = [
    baseUrl,
    ...values,
  ];

  const countResult = await db.query(
    `SELECT
       COUNT(DISTINCT m.id)::int AS count
     FROM media_files m
     JOIN articles a
       ON a.image =
          $1::text ||
          '/api/media/' ||
          m.id::text ||
          '/file'
     WHERE LOWER(a.status::text) = 'published'
     ${filterSql}`,
    countValues
  );

  const total =
    Number(
      countResult.rows[0]?.count ?? 0
    );

  const queryValues = [
    baseUrl,
    ...values,
    limit,
    offset,
  ];

  const limitParam =
    `$${queryValues.length - 1}`;

  const offsetParam =
    `$${queryValues.length}`;

  const result = await db.query(
    `SELECT DISTINCT ON (m.id)
       ${MEDIA_SELECT_COLUMNS}
     FROM media_files m
     JOIN articles a
       ON a.image =
          $1::text ||
          '/api/media/' ||
          m.id::text ||
          '/file'
     WHERE LOWER(a.status::text) = 'published'
     ${filterSql}
     ORDER BY
       m.id,
       m.created_at DESC
     LIMIT ${limitParam}
     OFFSET ${offsetParam}`,
    queryValues
  );

  return {
    data: result.rows.map(
      row =>
        mapRow(row as MediaRow)
    ),
    total,
    page,
    limit,
  };
}

export async function findById(id: string) {
  const result = await db.query(`SELECT * FROM media_files WHERE id = $1`, [id]);
  if (!result.rows.length) return null;
  return mapRow(result.rows[0] as MediaRow);
}

export async function findStorageById(id: string): Promise<{ id: string; storagePath: string; mimeType: string } | null> {
  const result = await db.query(
    `SELECT id, storage_path, mime_type
     FROM media_files
     WHERE id = $1`,
    [id]
  );

  if (!result.rows.length) return null;
  const row = result.rows[0] as { id: string; storage_path: string; mime_type: string };
  return {
    id: String(row.id),
    storagePath: row.storage_path,
    mimeType: row.mime_type,
  };
}

export async function hasPublishedMediaReference(path: string, ids: string[], connection: Pick<typeof db, 'query'> = db): Promise<boolean> {
  const urls = [...new Set(ids.length ? ids.flatMap(id => mediaPublicationUrls(path, id)) : mediaPublicationUrls(path))];
  const direct = await connection.query<{ published: boolean }>(`WITH candidates AS (
    SELECT array_agg(md5(url)) AS digests FROM unnest($1::text[]) AS url
  ) SELECT EXISTS (
    SELECT 1 FROM articles, candidates WHERE LOWER(status::text) = 'published'
      AND md5(image) = ANY(digests) AND image = ANY($1)
    UNION ALL
    SELECT 1 FROM special_issues, candidates WHERE status = 'published' AND (
      (md5(cover_image) = ANY(digests) AND cover_image = ANY($1)) OR
      (md5(pdf_url) = ANY(digests) AND pdf_url = ANY($1))
    )
    UNION ALL
    SELECT 1 FROM system_settings WHERE id = 1 AND general->>'logoUrl' = ANY($1)
  ) AS published`, [urls]);
  if (direct.rows[0]?.published) return true;

  // Preselect only plausible records, then authorize solely from the sanitized
  // link actually visible to readers. Text, dropped markup and comments confer no access.
  const articles = await connection.query<{ content: string }>(`SELECT content FROM articles
    WHERE LOWER(status::text) = 'published' AND
      (content LIKE '%/api/media/%' OR content LIKE '%/storage/v1/object/public/%')
      AND content LIKE ANY($1::text[])`,
    [urls.map(url => `%${url.replace(/[\\%_]/g, '\\$&')}%`)]);
  const known = new Set(urls);
  return articles.rows.some(row => {
    const links = sanitizeArticleHtml(row.content ?? '').matchAll(/<a\b[^>]*?\shref="([^"]+)"[^>]*>/gi);
    return [...links].some(link => known.has(link[1]!));
  });
}

export async function findMediaIdsByStoragePath(path: string): Promise<string[]> {
  const result = await db.query<{ id: string }>('SELECT id FROM media_files WHERE storage_path = $1', [path]);
  return result.rows.map(row => String(row.id));
}

export type CreateMediaInput = {
  fileName: string;
  diskName: string;
  storagePath: string;
  fileType: MediaType;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
};

export async function create(input: CreateMediaInput, connection: Pick<typeof db, 'query'> = db) {
  const result = await connection.query(
    `INSERT INTO media_files
    (
      file_name,
      disk_name,
      storage_path,
      file_type,
      mime_type,
      size,
      width,
      height
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING *`,
    [
      input.fileName,
      input.diskName,
      input.storagePath,
      input.fileType,
      input.mimeType,
      input.size,
      input.width ?? null,
      input.height ?? null,
    ]
  );

  return mapRow(result.rows[0] as MediaRow);
}

export type UpdateMediaInput = {
  altText?: string;
  caption?: string;
  tags?: string[];
};

export async function update(id: string, input: UpdateMediaInput) {
  const result = await db.query(
    `UPDATE media_files
     SET
       alt_text = COALESCE($1, alt_text),
       caption = COALESCE($2, caption),
       tags = COALESCE($3, tags),
       updated_at = NOW()
     WHERE id = $4
     RETURNING *`,
    [
      input.altText ?? null,
      input.caption ?? null,
      input.tags ?? null,
      id,
    ]
  );

  if (!result.rows.length) return null;
  return mapRow(result.rows[0] as MediaRow);
}

export async function remove(id: string): Promise<{ id: string; storagePath: string } | null> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Serialize publication-reference writers until the metadata deletion commits.
    const protectedDelivery = mediaDeliveryMode() !== 'legacy';
    await client.query(protectedDelivery
      ? 'LOCK TABLE articles, special_issues, media_files, system_settings IN SHARE ROW EXCLUSIVE MODE'
      : 'LOCK TABLE articles, media_files IN SHARE ROW EXCLUSIVE MODE');
    const usage = await findPublishedArticleUsageByMediaId(id, client);

    if (usage.length > 0) {
      throw Object.assign(
        new Error("Media is currently used by published articles."),
        {
          statusCode: 409,
          usage,
        }
      );
    }

    if (protectedDelivery) {
      const { rows } = await client.query<{ storage_path: string }>('SELECT storage_path FROM media_files WHERE id = $1', [id]);
      const path = rows[0]?.storage_path;
      if (path && isManagedMediaObject(path) && await hasPublishedMediaReference(path, [id], client)) {
        throw Object.assign(new Error('Media is currently used by published content.'), { statusCode: 409 });
      }
    }

    const result = await client.query(
      `DELETE FROM media_files
       WHERE id = $1
       RETURNING id, storage_path`,
      [id]
    );

    if (!result.rows.length) { await client.query('COMMIT'); return null; }
    const row = result.rows[0] as { id: string; storage_path: string };
    // Commit the retry records with the deletion, before touching external storage.
    await client.query(
      `INSERT INTO paragon_internal.storage_cleanup_jobs (storage_path, reason)
       SELECT path, 'media_deleted' FROM unnest($1::text[]) AS path
       ON CONFLICT (storage_path) WHERE completed_at IS NULL DO NOTHING`,
      [mediaStoragePaths(row.storage_path)]
    );
    await client.query('COMMIT');
    return {
      id: String(row.id),
      storagePath: row.storage_path,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function findPublishedArticleUsageByMediaId(mediaId: string, connection: Pick<typeof db, 'query'> = db) {
  const baseUrl = getApiBaseUrl();

  const result = await connection.query(
    `
    SELECT
      id,
      title,
      slug
    FROM articles
    WHERE LOWER(status::text) = 'published'
      AND image =
        $1::text ||
        '/api/media/' ||
        $2::text ||
        '/file'
    ORDER BY published_at DESC NULLS LAST, created_at DESC
    `,
    [baseUrl, mediaId]
  );

  return result.rows.map(row => ({
    id: String(row.id),
    title: row.title,
    slug: row.slug,
  }));
}
