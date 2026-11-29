import db from "../../config/db";
import {
  User,
  AuthStaffProfile,
  EligibleAdminStaff,
  ManagedUser,
  UserWithStaff,
} from "./user.types";

function mapRow(row: any): User {
  const base: User = {
    id: String(row.id),
    username: row.username,
    passwordHash: row.password_hash,
    authVersion: String(row.auth_version),
    role: row.role,
    isActive: row.is_active !== false,
  };

  return {
    ...base,
    ...(row.staff_id ? { staffId: String(row.staff_id) } : {}),
    ...(row.two_fa_enabled !== undefined && row.two_fa_enabled !== null
      ? { twoFaEnabled: Boolean(row.two_fa_enabled) }
      : {}),
    ...(row.last_login_at ? { lastLoginAt: new Date(row.last_login_at) } : {}),
    ...(row.created_at ? { createdAt: new Date(row.created_at) } : {}),
    ...(row.updated_at ? { updatedAt: new Date(row.updated_at) } : {}),
  };
}

function mapJoinedStaff(
  row: any
): AuthStaffProfile | null {
  if (!row.staff_profile_id) {
    return null;
  }

  return {
    id:
      String(
        row.staff_profile_id
      ),

    ...(
      row.staff_application_id
        ? {
            applicationId:
              String(
                row.staff_application_id
              ),
          }
        : {}
    ),

    fullName:
      String(
        row.staff_full_name ??
        ""
      ),

    email:
      String(
        row.staff_email ??
        ""
      ),

    ...(
      row.staff_student_id
        ? {
            studentId:
              String(
                row.staff_student_id
              ),
          }
        : {}
    ),

    ...(
      row.staff_year_level
        ? {
            yearLevel:
              String(
                row.staff_year_level
              ),
          }
        : {}
    ),

    ...(
      row.staff_college_id
        ? {
            collegeId:
              String(
                row.staff_college_id
              ),
          }
        : {}
    ),

    ...(
      row.staff_program_id
        ? {
            programId:
              String(
                row.staff_program_id
              ),
          }
        : {}
    ),

    ...(
      row.staff_position_id
        ? {
            positionId:
              String(
                row.staff_position_id
              ),
          }
        : {}
    ),

    ...(
      row.staff_sub_role
        ? {
            subRole:
              String(
                row.staff_sub_role
              ),
          }
        : {}
    ),

    ...(
      row.staff_assigned_section
        ? {
            assignedSection:
              String(
                row.staff_assigned_section
              ),
          }
        : {}
    ),

    ...(
      row.staff_assigned_role
        ? {
            assignedRole:
              String(
                row.staff_assigned_role
              ),
          }
        : {}
    ),

    ...(
      row.staff_created_at
        ? {
            createdAt:
              new Date(
                row.staff_created_at
              ),
          }
        : {}
    ),
  };
}

export async function findByUsername(username: string): Promise<User | undefined> {
  const result = await db.query(
    `SELECT *
     FROM users
     WHERE username = $1`,
    [username]
  );

  return result.rows[0] ? mapRow(result.rows[0]) : undefined;
}

export async function findById(id: string): Promise<User | undefined> {
  const result = await db.query(
    `SELECT *
     FROM users
     WHERE id = $1`,
    [id]
  );

  return result.rows[0] ? mapRow(result.rows[0]) : undefined;
}

export async function findByIdWithStaff(
  id: string
): Promise<UserWithStaff | undefined> {
  const result =
    await db.query(
      `SELECT
         u.id,
         u.username,
         u.password_hash,
         u.auth_version,
         u.is_active,
         u.role,
         u.staff_id,
         u.two_fa_enabled,
         u.last_login_at,
         u.created_at,
         u.updated_at,

         sm.id
           AS staff_profile_id,

         sm.application_id
           AS staff_application_id,

         sm.full_name
           AS staff_full_name,

         sm.email
           AS staff_email,

         sm.student_id
           AS staff_student_id,

         sm.year_level
           AS staff_year_level,

         sm.college_id
           AS staff_college_id,

         sm.program_id
           AS staff_program_id,

         sm.position_id
           AS staff_position_id,

         sm.sub_role
           AS staff_sub_role,

         sm.assigned_section
           AS staff_assigned_section,

         sm.assigned_role
           AS staff_assigned_role,

         sm.created_at
           AS staff_created_at

       FROM users u

       LEFT JOIN staff_members sm
         ON sm.id = u.staff_id

       WHERE u.id = $1

       LIMIT 1`,
      [id]
    );

  const row =
    result.rows[0];

  if (!row) {
    return undefined;
  }

  return {
    user:
      mapRow(row),

    staff:
      mapJoinedStaff(row),
  };
}

export async function listAll(): Promise<User[]> {
  const result = await db.query(
    `SELECT *
     FROM users
     ORDER BY created_at DESC`
  );

  return result.rows.map(mapRow);
}

export async function listManagedUsers(): Promise<ManagedUser[]> {
  const result = await db.query(
    `SELECT
       u.*,
       sm.id AS staff_profile_id,
       sm.application_id AS staff_application_id,
       sm.full_name AS staff_full_name,
       sm.email AS staff_email,
       sm.student_id AS staff_student_id,
       sm.year_level AS staff_year_level,
       sm.college_id AS staff_college_id,
       sm.program_id AS staff_program_id,
       sm.position_id AS staff_position_id,
       sm.sub_role AS staff_sub_role,
       sm.assigned_section AS staff_assigned_section,
       sm.assigned_role AS staff_assigned_role,
       sm.created_at AS staff_created_at
     FROM users u
     LEFT JOIN staff_members sm ON sm.id = u.staff_id
     ORDER BY u.is_active DESC, u.created_at DESC`
  );

  return result.rows.map(row => {
    const { passwordHash: _passwordHash, authVersion: _authVersion, ...user } = mapRow(row);
    return {
      ...user,
      staff: mapJoinedStaff(row),
    };
  });
}

export async function listEligibleAdminStaff(): Promise<EligibleAdminStaff[]> {
  const result = await db.query(
    `SELECT DISTINCT ON (sm.id)
       sm.*,
       ebm.section AS board_section,
       ebm.role AS board_role
     FROM staff_members sm
     JOIN editorial_board_members ebm ON ebm.staff_id = sm.id
     JOIN editorial_boards eb
       ON eb.id = ebm.board_id
      AND eb.is_active = TRUE
     LEFT JOIN users u ON u.staff_id = sm.id
     WHERE u.id IS NULL
     ORDER BY sm.id, ebm.created_at DESC`
  );

  return result.rows.map(row => ({
    id: String(row.id),
    ...(row.application_id
      ? { applicationId: String(row.application_id) }
      : {}),
    fullName: String(row.full_name),
    email: String(row.email),
    ...(row.student_id ? { studentId: String(row.student_id) } : {}),
    ...(row.year_level ? { yearLevel: String(row.year_level) } : {}),
    ...(row.college_id ? { collegeId: String(row.college_id) } : {}),
    ...(row.program_id ? { programId: String(row.program_id) } : {}),
    ...(row.position_id ? { positionId: String(row.position_id) } : {}),
    ...(row.sub_role ? { subRole: String(row.sub_role) } : {}),
    ...(row.assigned_section
      ? { assignedSection: String(row.assigned_section) }
      : {}),
    ...(row.assigned_role
      ? { assignedRole: String(row.assigned_role) }
      : {}),
    ...(row.created_at ? { createdAt: new Date(row.created_at) } : {}),
    boardSection: String(row.board_section),
    boardRole: String(row.board_role),
  }));
}

export async function isEligibleAdminStaff(staffId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1
       FROM editorial_board_members ebm
       JOIN editorial_boards eb
         ON eb.id = ebm.board_id
        AND eb.is_active = TRUE
       LEFT JOIN users u ON u.staff_id = ebm.staff_id
      WHERE ebm.staff_id = $1
        AND u.id IS NULL
      LIMIT 1`,
    [staffId]
  );
  return Boolean(result.rowCount);
}

export async function countActiveAdmins(): Promise<number> {
  const result = await db.query(
    `SELECT COUNT(*) AS count
       FROM users
      WHERE role = 'admin'
        AND is_active = TRUE`
  );
  return Number(result.rows[0]?.count ?? 0);
}

export async function create(input: {
  username: string;
  passwordHash: string;
  role: string;
  staffId?: string;
}): Promise<User> {
  const result = await db.query(
    `INSERT INTO users (username, password_hash, role, staff_id)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [input.username, input.passwordHash, input.role, input.staffId ?? null]
  );

  return mapRow(result.rows[0]);
}

export async function updateUser(
  id: string,
  patch: Partial<{
    passwordHash: string;
    role: string;
    staffId: string | null;
    twoFaEnabled: boolean;
    isActive: boolean;
  }>,
  audit?: (client: Pick<import('pg').PoolClient, 'query'>) => Promise<() => Promise<void>>
): Promise<User | undefined> {
  const sets: string[] = [];
  const values: any[] = [];
  let idx = 1;

  if (patch.passwordHash !== undefined) {
    sets.push(`password_hash = $${idx++}`);
    values.push(patch.passwordHash);
  }
  if (patch.role !== undefined) {
    sets.push(`role = $${idx++}`);
    values.push(patch.role);
  }
  if (patch.staffId !== undefined) {
    sets.push(`staff_id = $${idx++}`);
    values.push(patch.staffId);
  }
  if (patch.twoFaEnabled !== undefined) {
    sets.push(`two_fa_enabled = $${idx++}`);
    values.push(patch.twoFaEnabled);
  }
  if (patch.isActive !== undefined) {
    sets.push(`is_active = $${idx++}`);
    values.push(patch.isActive);
  }

  if (sets.length === 0) return await findById(id);

  sets.push(`updated_at = NOW()`);
  values.push(id);

  const revokeSessions = patch.passwordHash !== undefined || patch.role !== undefined ||
    patch.staffId !== undefined || patch.isActive !== undefined || patch.twoFaEnabled !== undefined;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // Serialize membership changes before reading the count on this connection.
    if (patch.role !== undefined || patch.isActive !== undefined) {
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
      const existing = await client.query("SELECT role, is_active FROM users WHERE id = $1", [id]);
      const current = existing.rows[0];
      if (current?.role === "admin" && current.is_active &&
          (patch.isActive === false || (patch.role !== undefined && patch.role !== "admin"))) {
        const count = await client.query("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = TRUE");
        if (Number(count.rows[0].count) <= 1) {
          throw Object.assign(new Error("At least one active administrator is required"), { statusCode: 409 });
        }
      }
    }
    const result = await client.query(
      `WITH updated AS (UPDATE users
       SET ${sets.join(", ")}
       WHERE id = $${idx}
       RETURNING *), revoked AS (
         UPDATE user_sessions SET revoked_at = NOW()
         WHERE user_id IN (SELECT id FROM updated)
           AND revoked_at IS NULL AND ${revokeSessions ? "TRUE" : "FALSE"}
         RETURNING id
       ) SELECT * FROM updated`,
      values
    );

    const afterCommit = result.rows[0] ? await audit?.(client) : undefined;
    await client.query("COMMIT");
    void afterCommit?.();
    return result.rows[0] ? mapRow(result.rows[0]) : undefined;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function setLastLogin(id: string): Promise<void> {
  await db.query(`UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [id]);
}

export async function changePasswordForSession(input: {
  userId: string;
  sessionId: string;
  authVersion: string;
  currentPasswordHash: string;
  newPasswordHash: string;
  audit?: (client: Pick<import('pg').PoolClient, 'query'>) => Promise<() => Promise<void>>;
}): Promise<boolean> {
  const { userId, sessionId, authVersion, currentPasswordHash, newPasswordHash, audit } = input;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // Match the lock order used by administrative changes that revoke sessions.
    const account = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND is_active AND developer_email IS NULL
         AND auth_version = $2::bigint AND password_hash = $3
       FOR UPDATE`,
      [userId, authVersion, currentPasswordHash]
    );
    const session = account.rowCount && (await client.query(
      `SELECT id FROM user_sessions
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
         AND COALESCE(last_active_at, created_at) >= clock_timestamp() - INTERVAL '8 hours'
       FOR UPDATE`,
      [sessionId, userId]
    )).rowCount;
    if (!session) {
      await client.query("ROLLBACK");
      return false;
    }
    await client.query("UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1", [
      userId, newPasswordHash,
    ]);
    await client.query("UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", [
      userId,
    ]);
    const afterCommit = await audit?.(client);
    await client.query("COMMIT");
    void afterCommit?.();
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
