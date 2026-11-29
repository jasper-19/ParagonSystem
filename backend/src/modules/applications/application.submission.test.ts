import assert from "node:assert/strict";
import { mock, test } from "node:test";
import db from "../../config/db";
import { create, updateApplicationSettings } from "./application.repository";
import { createApplicationSchema } from "./application.schema";

test("submission acquires a settings row lock before inserting and rejects a closed window", async () => {
  const statements: string[] = [];
  let released = false;
  const connection = mock.method(db, "connect", async () => ({
    query: async (statement: string) => {
      statements.push(statement);
      return { rows: statement.includes("FOR SHARE") ? [{ is_open: false, announcement: "Recruitment has ended." }] : [] };
    },
    release: () => { released = true; },
  }));
  try {
    await assert.rejects(create({}), { statusCode: 403, message: "Recruitment has ended." });
    assert.deepEqual(statements, [
      "BEGIN",
      "SELECT is_open, announcement, applicant_privacy_notice FROM application_settings WHERE id = 1 FOR SHARE",
      "ROLLBACK",
    ]);
    assert.equal(released, true);
  } finally {
    connection.mock.restore();
  }
});

test("application preferences must match the public role catalog", () => {
  const input = {
    fullName: "Example Applicant", email: "applicant@example.test", studentId: "01-00001",
    yearLevel: "1st_year", collegeId: "fixture-college", programId: "fixture-program",
    motivation: "I would like to contribute to the publication.",
  };
  const writer = { positionId: "writer", categories: ["News"] };
  assert.equal(createApplicationSchema.safeParse({ ...input, selectedPositions: [writer] }).success, true);
  for (const selectedPositions of [
    [{ ...writer, categories: [] }], [{ ...writer, categories: ["Photojournalist"] }],
    [{ ...writer, positionId: "unknown" }], [writer, writer],
  ]) {
    assert.equal(createApplicationSchema.safeParse({ ...input, selectedPositions }).success, false);
  }
});

test("submission rolls back when the program is unavailable for the selected college", async () => {
  const statements: string[] = [];
  const connection = mock.method(db, "connect", async () => ({
    query: async (statement: string) => {
      statements.push(statement);
      return { rows: statement.includes("FROM application_settings") ? [{ is_open: true, applicant_privacy_notice: "Current applicant privacy notice" }] : [] };
    },
    release() {},
  }));
  try {
    await assert.rejects(create({ collegeId: "first", programId: "other" }), { statusCode: 400 });
    assert.equal(statements.some(statement => statement.includes("INSERT INTO applications")), false);
    assert.equal(statements[statements.length - 1], "ROLLBACK");
  } finally {
    connection.mock.restore();
  }
});

test('recruitment settings and audit intent commit or roll back together', async () => {
  const statements: string[] = [];
  const connection = mock.method(db, 'connect', async () => ({
    query: async (sql: string) => {
      statements.push(sql.trim().split(/\s+/)[0]!);
      return { rows: [{ is_open: true, announcement: 'Fixture announcement', applicant_privacy_notice: 'Fixture privacy information' }] };
    },
    release() { statements.push('release'); },
  }));
  try {
    await assert.rejects(updateApplicationSettings({ isOpen: true }, async () => {
      statements.push('audit');
      throw new Error('audit unavailable');
    }), /audit unavailable/);
    assert.deepEqual(statements, ['BEGIN', 'UPDATE', 'audit', 'ROLLBACK', 'release']);
    statements.length = 0;
    await updateApplicationSettings({ isOpen: true }, async () => {
      statements.push('audit');
      return async () => { statements.push('broadcast'); };
    });
    assert.deepEqual(statements, ['BEGIN', 'UPDATE', 'audit', 'COMMIT', 'broadcast', 'release']);
  } finally {
    connection.mock.restore();
  }
});
