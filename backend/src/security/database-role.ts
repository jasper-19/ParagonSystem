import type { QueryResult } from 'pg';

type Database = { query(sql: string): Promise<QueryResult<{ finding: string }>> };

export async function assertRestrictedDatabaseRole(db: Database): Promise<void> {
  const { rows } = await db.query(`
    WITH protected_relation AS (
      SELECT c.oid, c.relowner, c.relrowsecurity, n.nspname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND (
        n.nspname = 'paragon_internal' OR (
          n.nspname = 'public' AND c.relname IN (
            'activity_logs', 'application_settings', 'applications', 'article_credits',
            'articles', 'article_slug_history', 'colleges', 'editorial_board_members',
            'editorial_boards', 'media_files', 'notifications', 'programs', 'special_issues',
            'staff_members', 'system_settings', 'user_sessions', 'users'
          )
        )
      )
    )
    SELECT 'elevated role attributes or membership' AS finding WHERE EXISTS (
      SELECT FROM pg_roles r WHERE pg_has_role(session_user, r.oid, 'MEMBER')
      AND (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
        OR r.rolname IN ('pg_read_all_data', 'pg_write_all_data', 'pg_execute_server_program',
          'pg_read_server_files', 'pg_write_server_files'))
    )
    UNION ALL SELECT 'application schema is incomplete' WHERE
      (SELECT count(*) FROM protected_relation WHERE nspname = 'public') < 17 OR
      NOT EXISTS (SELECT FROM pg_namespace WHERE nspname = 'paragon_internal')
    UNION ALL SELECT 'runtime role owns application relations' WHERE EXISTS (
      SELECT FROM protected_relation WHERE pg_has_role(session_user, relowner, 'MEMBER')
    )
    UNION ALL SELECT 'runtime role can create application objects' WHERE
      has_database_privilege(session_user, current_database(), 'CREATE') OR
      EXISTS (SELECT FROM pg_namespace n WHERE n.nspname IN ('public', 'paragon_internal')
        AND has_schema_privilege(session_user, n.oid, 'CREATE'))
    UNION ALL SELECT 'application RLS protection missing' WHERE EXISTS (
      SELECT FROM protected_relation WHERE nspname = 'public' AND NOT relrowsecurity
    )
    UNION ALL SELECT 'browser role has application table or column access' WHERE EXISTS (
      SELECT FROM protected_relation p CROSS JOIN pg_roles r
      WHERE r.rolname IN ('anon', 'authenticated') AND (
        has_table_privilege(r.oid, p.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') OR
        has_any_column_privilege(r.oid, p.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
      )
    )
    UNION ALL SELECT 'browser role can access internal schema' WHERE EXISTS (
      SELECT FROM pg_namespace n CROSS JOIN pg_roles r
      WHERE n.nspname = 'paragon_internal' AND r.rolname IN ('anon', 'authenticated')
        AND has_schema_privilege(r.oid, n.oid, 'USAGE, CREATE')
    )
  `);
  if (rows.length) throw new Error(`Unsafe application database configuration: ${rows.map(row => row.finding).join(', ')}`);
}
