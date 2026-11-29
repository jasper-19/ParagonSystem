import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { promisify } from "node:util";
import { Client } from "pg";

const run = promisify(execFile);

test("the migration command provisions an empty database and upgrades a legacy schema", {
  skip: process.env.MIGRATION_LOCAL_DB_TESTS !== "1",
}, async t => {
  const { DB_HOST, DB_PORT, DB_USER, DB_NAME, DB_PASSWORD } = process.env;
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(DB_HOST, "127.0.0.1");
  assert.equal(DB_USER, "paragon_test");
  assert.equal(DB_NAME, "paragon_test");
  const port = Number(DB_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
  const connection = { host: DB_HOST, port, user: DB_USER, password: DB_PASSWORD ?? "", connectionTimeoutMillis: 5000 };
  const newDatabase = async () => {
    const database = `paragon_migrate_${randomUUID().replace(/-/g, "")}`;
    const owner = new Client({ ...connection, database: DB_NAME });
    await owner.connect();
    try {
      // Both fixture databases live only in the disposable test cluster.
      await owner.query(`CREATE DATABASE ${database} TEMPLATE template0`);
    } finally {
      await owner.end();
    }
    return database;
  };
  const migrate = (database: string) => run(process.execPath, ["--import", "tsx", "src/scripts/migrate.ts"], {
    env: { ...process.env, DB_NAME: database, DB_PASSWORD: connection.password },
    timeout: 60_000,
  });

  await t.test("boots and serves article and recruitment reads on a fresh schema", async () => {
    const database = await newDatabase();
    await Promise.all([migrate(database), migrate(database)]);
    process.env.DB_NAME = database;
    process.env.DB_PASSWORD = connection.password;
    process.env.SUPABASE_URL = "https://supabase.invalid";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-fixture";
    const { default: pool, initializeDatabase } = await import("../config/db");
    try {
      await initializeDatabase();
      const { assertAuthVersionSchema } = await import("../security/auth-version");
      const { assertGoogleEmailSchema } = await import("../security/google-email-schema");
      await assertAuthVersionSchema(pool);
      await assertGoogleEmailSchema(pool);

      const access = await pool.query(`SELECT bool_and(relrowsecurity) AS protected FROM pg_class
        WHERE oid IN ('public.applications'::regclass, 'public.application_settings'::regclass,
          'public.articles'::regclass, 'public.article_credits'::regclass)`);
      assert.equal(access.rows[0].protected, true);
      const { assertRestrictedDatabaseRole } = await import('../security/database-role');
      await assert.rejects(assertRestrictedDatabaseRole(pool), /elevated role attributes or membership/);
      const roleClient = await pool.connect();
      try {
        const runtimeRole = `runtime_fixture_${randomUUID().replace(/-/g, '')}`;
        await roleClient.query('BEGIN');
        await roleClient.query(`CREATE ROLE ${runtimeRole}`);
        await roleClient.query(`SET SESSION AUTHORIZATION ${runtimeRole}`);
        await assert.doesNotReject(assertRestrictedDatabaseRole(roleClient));
      } finally {
        await roleClient.query('ROLLBACK');
        await roleClient.query('RESET SESSION AUTHORIZATION');
        roleClient.release();
      }

      const { removeUnreferencedStorageObject } = await import('../storage/storage-cleanup.repository');
      const lockedPath = 'media/cleanup-fixture/thumbnail.webp';
      let allowRemoval!: () => void;
      let removalStarted!: () => void;
      const waitForRemoval = new Promise<void>(resolve => { removalStarted = resolve; });
      const finishRemoval = new Promise<void>(resolve => { allowRemoval = resolve; });
      const cleanup = removeUnreferencedStorageObject(lockedPath, async () => {
        removalStarted();
        await finishRemoval;
      });
      try {
        await Promise.race([waitForRemoval, cleanup]);
        const { create: createMedia } = await import('../modules/media/media.repository');
        await createMedia({ storagePath: 'media/unrelated/large.webp', fileName: 'fixture.webp',
          diskName: 'fixture.webp', fileType: 'image', mimeType: 'image/webp', size: 10 });
        const probe = await pool.query(`SELECT pg_try_advisory_xact_lock(hashtextextended($1, 425013)) AS acquired`,
          ['media/cleanup-fixture/large.webp']);
        assert.equal(probe.rows[0].acquired, false);
      } finally {
        allowRemoval();
        await cleanup;
      }

      const { create, archive, findById } = await import("../modules/articles/article.repository");
      const staff = await pool.query("INSERT INTO staff_members (full_name, email) VALUES ($1, $2) RETURNING id", [
        "Fixture Writer", "writer@example.invalid",
      ]);
      const article = await create({
        title: "Fixture Article", slug: "fixture-article", excerpt: "Introduction", content: "<p>Text</p>",
        author: "Fixture Writer", category: "News", status: "Published", tags: ["fixture"],
        credits: [{ staffId: staff.rows[0].id, creditType: "author", creditedName: "Fixture Writer" }],
      });
      assert.equal(article.status, "Published");
      await assert.rejects(archive(article.id, () => async () => { throw new Error('audit fixture failure'); }), /audit fixture failure/);
      assert.equal((await findById(article.id))?.status, "Published");

      const mediaEnv = process.env;
      process.env = { ...mediaEnv, MEDIA_DELIVERY_MODE: 'private', API_BASE_URL: 'https://api.invalid/',
        SUPABASE_STORAGE_BUCKET: 'paragon-media' };
      try {
        const { create: createMedia, hasPublishedMediaReference, remove: removeMedia } = await import('../modules/media/media.repository');
        const objectId = randomUUID();
        const cover = `media/${objectId}/large.webp`;
        const attachment = 'media/public_link/attachment.pdf';
        const draftOnly = 'media/draft-link/attachment.pdf';
        const storageRoot = 'https://supabase.invalid/storage/v1/object/public/paragon-media/';
        const media = await createMedia({ fileName: 'cover.webp', diskName: 'cover.webp', storagePath: cover,
          fileType: 'image', mimeType: 'image/webp', size: 10 });
        assert.equal(media.fileUrl, `https://api.invalid/api/media/${media.id}/file`);
        await pool.query('UPDATE articles SET image = $2, content = $3 WHERE id = $1', [article.id, storageRoot + cover,
          `<a href="${storageRoot}${attachment}">Download</a><p>${storageRoot}${draftOnly}</p>`]);
        assert.equal(await hasPublishedMediaReference(`media/${objectId}/thumbnail.webp`, [media.id]), true);
        assert.equal(await hasPublishedMediaReference(attachment, []), true);
        assert.equal(await hasPublishedMediaReference(draftOnly, []), false);
        await assert.rejects(removeMedia(media.id), { statusCode: 409 });
        assert.equal(await removeUnreferencedStorageObject(attachment, async () => assert.fail('published object removed')), false);
        await pool.query("UPDATE articles SET status = 'Archived' WHERE id = $1", [article.id]);
        assert.equal(await hasPublishedMediaReference(cover, [media.id]), false);
        assert.equal(await hasPublishedMediaReference(attachment, []), false);
        assert.ok(await removeMedia(media.id));
        await pool.query("UPDATE articles SET status = 'Published', image = NULL, content = '<p>Text</p>' WHERE id = $1", [article.id]);
      } finally {
        process.env = mediaEnv;
      }
      const { default: app } = await import("../app");
      const server = app.listen(0, "127.0.0.1");
      try {
        await once(server, "listening");
        const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const settings = await fetch(`${origin}/api/applications/settings`, { signal: AbortSignal.timeout(5000) });
        assert.equal(settings.status, 200);
        assert.equal((await settings.json() as { isOpen: boolean }).isOpen, false);
        const feed = await fetch(`${origin}/api/articles/fixture-article/feed`, { signal: AbortSignal.timeout(5000) });
        assert.equal(feed.status, 200);
        assert.equal((await feed.json() as { article: { slug: string } }).article.slug, "fixture-article");
        const category = await fetch(`${origin}/api/articles/category/News?limit=1`, { signal: AbortSignal.timeout(5000) });
        const cards = await category.json() as Array<Record<string, unknown>>;
        assert.equal(category.status, 200);
        assert.equal(cards.length, 1);
        const [card] = cards;
        assert.ok(card);
        assert.equal(card.slug, "fixture-article");
        assert.equal("content" in card, false);
        const homepage = await fetch(`${origin}/api/articles/homepage-feed`, { signal: AbortSignal.timeout(5000) });
        assert.equal(homepage.status, 200);

        const applications = await import("../modules/applications/application.repository");
        await applications.updateApplicationSettings({ isOpen: true });
        const openSettings = await fetch(`${origin}/api/applications/settings`, { signal: AbortSignal.timeout(5000) });
        const recruitment = await openSettings.json() as { isOpen: boolean; applicantPrivacyNotice: string };
        assert.equal(recruitment.isOpen, true);
        assert.match(recruitment.applicantPrivacyNotice, /Recruitment applications/);
        const editedNotice = "Use the publication contact for questions about your application.";
        await applications.updateApplicationSettings({ applicantPrivacyNotice: editedNotice });
        const updatedSettings = await fetch(`${origin}/api/applications/settings`, { signal: AbortSignal.timeout(5000) });
        assert.equal((await updatedSettings.json() as { applicantPrivacyNotice: string }).applicantPrivacyNotice, editedNotice);
        const selectedPositions = [{ positionId: "writer", categories: ["News"] }];
        const applicant = await applications.create({
          fullName: "Fixture Applicant", email: "applicant@example.invalid", studentId: "00-00001",
          yearLevel: "1st_year", collegeId: "cics", programId: "it", selectedPositions,
          motivation: "This is synthetic migration fixture data.",
        });
        assert.equal(applicant.status, "pending");
        assert.equal(applicant.positionId, undefined);
        assert.deepEqual(applicant.selectedPositions, selectedPositions);

        await pool.query("INSERT INTO editorial_boards (academic_year, adviser_name, is_active) VALUES ('2026-2027', 'Fixture Adviser', TRUE)");
        const { createStaffFromApplication, deleteStaffMember } = await import("../modules/staff/staff.service");
        const { assignApplication } = await import("../modules/applications/application.service");
        const coordinates = [applicant.id, "Staff Writers", "News Writer"] as const;
        await assert.rejects(assignApplication(...coordinates), { statusCode: 409 });
        await applications.acceptApplication(applicant.id);
        await assert.rejects(assignApplication(...coordinates, () => async () => { throw new Error('audit fixture failure'); }), /audit fixture failure/);
        assert.equal((await applications.findById(applicant.id))?.assigned, false);
        assert.equal((await pool.query("SELECT id FROM staff_members WHERE application_id = $1", [applicant.id])).rowCount, 0);
        const results = await Promise.allSettled([createStaffFromApplication(...coordinates), assignApplication(...coordinates)]);
        assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
        assert.equal((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason.statusCode, 409);
        const assignment = await pool.query("SELECT id FROM staff_members WHERE application_id = $1", [applicant.id]);
        assert.equal(assignment.rowCount, 1);
        assert.equal((await applications.findById(applicant.id))?.assigned, true);
        assert.equal((await pool.query("SELECT 1 FROM editorial_board_members WHERE staff_id = $1", [assignment.rows[0].id])).rowCount, 1);
        await deleteStaffMember(assignment.rows[0].id);
        assert.equal((await applications.findById(applicant.id))?.assigned, false);
        assert.equal((await pool.query("SELECT 1 FROM editorial_board_members WHERE staff_id = $1", [assignment.rows[0].id])).rowCount, 0);
      } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      }
    } finally {
      process.env.DB_NAME = DB_NAME;
      await pool.end();
    }
  });

  await t.test("preserves legacy data on upgrade and rerun", async () => {
    const database = await newDatabase();
    const fixture = new Client({ ...connection, database });
    await fixture.connect();
    try {
      await fixture.query(`
        CREATE TYPE application_status AS ENUM ('pending', 'interview_scheduled', 'interview_completed', 'accepted', 'rejected');
        CREATE TABLE applications (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), full_name text NOT NULL, selected_positions jsonb,
          position_id text, status application_status NOT NULL DEFAULT 'pending'
        );
        INSERT INTO applications (full_name, selected_positions, position_id, status)
          VALUES ('Legacy Applicant', '[{"positionId":"writer","categories":["News"]}]', 'writer', 'accepted');
        CREATE TABLE application_settings (
          id integer PRIMARY KEY, is_open boolean NOT NULL, announcement text NOT NULL, updated_at timestamptz DEFAULT NOW()
        );
        INSERT INTO application_settings VALUES (1, TRUE, 'Recruitment is open in this fixture.');
        CREATE TABLE articles (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug varchar(255) UNIQUE NOT NULL, title text NOT NULL,
          status text NOT NULL, photo_by varchar(2000)
        );
        INSERT INTO articles (slug, title, status, photo_by) VALUES ('legacy-story', 'Legacy Title', 'Published', 'Legacy Photographer');
        CREATE TABLE article_credits (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(), article_id uuid REFERENCES articles(id), staff_id uuid NOT NULL,
          credit_type varchar(30) NOT NULL, credited_name varchar(255) NOT NULL
        );
        INSERT INTO article_credits (article_id, staff_id, credit_type, credited_name)
          SELECT id, gen_random_uuid(), 'author', 'Legacy Writer' FROM articles;
      `);
      await migrate(database);
      await migrate(database);
      const applications = await fixture.query("SELECT full_name, selected_positions, position_id, status, assigned, year_level FROM applications");
      assert.deepEqual(applications.rows, [{
        full_name: "Legacy Applicant", selected_positions: [{ positionId: "writer", categories: ["News"] }],
        position_id: "writer", status: "accepted", assigned: false, year_level: "unspecified",
      }]);
      const settings = await fixture.query("SELECT is_open, announcement FROM application_settings");
      assert.deepEqual(settings.rows, [{ is_open: true, announcement: "Recruitment is open in this fixture." }]);
      const articles = await fixture.query(`
        SELECT a.title, a.status, a.photo_by, a.language, a.content_modified_at, c.credited_name
        FROM articles a JOIN article_slug_history h ON h.article_id = a.id AND h.slug = a.slug
        JOIN article_credits c ON c.article_id = a.id
      `);
      assert.deepEqual(articles.rows, [{
        title: "Legacy Title", status: "Published", photo_by: "Legacy Photographer", language: "mul",
        content_modified_at: null, credited_name: "Legacy Writer",
      }]);
    } finally {
      await fixture.end();
    }
  });
});
