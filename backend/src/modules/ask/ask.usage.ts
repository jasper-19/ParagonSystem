import db from "../../config/db";
import type { readAskConfig } from "./ask.config";

type UsageMetric =
  | "request" | "answered" | "insufficient" | "fallback" | "unavailable"
  | "rate_limited" | "cached" | "budget_exhausted" | "provider_error"
  | "helpful" | "unhelpful";

// The caller supplies a keyed digest. Reject malformed identifiers before SQL
// so an accidental raw address never appears in a database error or query.
export async function takeVisit(visitor: string, config: ReturnType<typeof readAskConfig>): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(visitor)) return false;
  // All three windows live on one row. Concurrent requests serialize on the
  // primary key and a denied request consumes none of the other windows.
  const result = await db.query(`
    WITH clock AS (
      SELECT statement_timestamp() AT TIME ZONE 'UTC' AS stamp
    ), expired AS (
      DELETE FROM paragon_internal.ask_visits WHERE (day, visitor_hash) IN (
        SELECT day, visitor_hash FROM paragon_internal.ask_visits
        WHERE day < (SELECT stamp::date FROM clock)
        ORDER BY day, visitor_hash LIMIT 100 FOR UPDATE SKIP LOCKED
      )
    )
    INSERT INTO paragon_internal.ask_visits AS v
      (day, visitor_hash, minute_slot, minute_count, hour_slot, hour_count, day_count)
    SELECT stamp::date, $1, extract(hour FROM stamp)::int * 60 + extract(minute FROM stamp)::int,
           1, extract(hour FROM stamp)::int, 1, 1
    FROM clock
    ON CONFLICT (day, visitor_hash) DO UPDATE SET
      minute_slot = excluded.minute_slot,
      minute_count = CASE WHEN v.minute_slot = excluded.minute_slot THEN v.minute_count + 1 ELSE 1 END,
      hour_slot = excluded.hour_slot,
      hour_count = CASE WHEN v.hour_slot = excluded.hour_slot THEN v.hour_count + 1 ELSE 1 END,
      day_count = v.day_count + 1
    WHERE v.minute_slot <= excluded.minute_slot
      AND (v.minute_slot < excluded.minute_slot OR v.minute_count < $2)
      AND (v.hour_slot < excluded.hour_slot OR v.hour_count < $3)
      AND v.day_count < $4
    RETURNING 1`, [visitor, config.perMinute, config.perHour, config.perDay]);
  return result.rowCount === 1;
}

// Reserve before a provider call. A timeout does not prove the call was free.
export async function reserveNeurons(amount: number, limit: number): Promise<boolean> {
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(limit) ||
      amount < 1 || amount > limit || limit > 4000) return false;
  const result = await db.query(`
    INSERT INTO paragon_internal.ask_usage AS u (day, metric, total)
    VALUES ((statement_timestamp() AT TIME ZONE 'UTC')::date, 'neurons', $1)
    ON CONFLICT (day, metric) DO UPDATE SET total = u.total + excluded.total
    WHERE u.total + excluded.total <= $2
    RETURNING 1`, [amount, limit]);
  return result.rowCount === 1;
}

// Keep 90 UTC days of aggregate counts. Both cleanup operations are
// opportunistic, so no scheduler or new background process is required.
export async function recordMetric(metric: UsageMetric): Promise<void> {
  await db.query(`
    WITH expired AS (
      DELETE FROM paragon_internal.ask_usage
      WHERE day < (statement_timestamp() AT TIME ZONE 'UTC')::date - 89
    )
    INSERT INTO paragon_internal.ask_usage AS u (day, metric, total)
    VALUES ((statement_timestamp() AT TIME ZONE 'UTC')::date, $1, 1)
    ON CONFLICT (day, metric) DO UPDATE SET total = u.total + 1`, [metric]);
}
