import assert from "node:assert/strict";
import test from "node:test";
import db from "../config/db";
import { withReservedPdfUpload } from "./storage-cleanup.repository";

test("commits PDF upload recovery intent before I/O and completes it with the reference write", async t => {
  const commands: string[] = [];
  const connection = {
    query: async (sql: string) => {
      commands.push(sql);
      return { rows: [{ id: "cleanup-id" }] };
    },
    release: () => { commands.push("RELEASE"); },
  };
  t.mock.method(db, "connect", async () => connection);

  const result = await withReservedPdfUpload("private-special-issues/fixture.pdf", async linked => {
    assert.equal(linked, connection);
    assert.match(commands[0]!, /^INSERT INTO paragon_internal\.storage_cleanup_jobs/);
    assert.equal(commands[1], "BEGIN");
    assert.match(commands[3]!, /FOR UPDATE/);
    commands.push("UPLOAD", "REFERENCE WRITE");
    return "saved";
  });

  assert.equal(result, "saved");
  assert.match(commands[6]!, /^UPDATE paragon_internal\.storage_cleanup_jobs SET completed_at/);
  assert.deepEqual(commands.slice(7), ["COMMIT", "RELEASE"]);
});

test("leaves the committed PDF upload reservation pending when the reference write fails", async t => {
  const commands: string[] = [];
  t.mock.method(db, "connect", async () => ({
    query: async (sql: string) => {
      commands.push(sql);
      return { rows: [{ id: "cleanup-id" }] };
    },
    release: () => { commands.push("RELEASE"); },
  }));

  await assert.rejects(withReservedPdfUpload("private-special-issues/fixture.pdf", async () => {
    throw new Error("reference write failed");
  }), /reference write failed/);

  assert.match(commands[0]!, /^INSERT INTO paragon_internal\.storage_cleanup_jobs/);
  assert.deepEqual(commands.slice(4), ["ROLLBACK", "RELEASE"]);
});
