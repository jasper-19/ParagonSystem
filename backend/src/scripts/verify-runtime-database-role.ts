import pool from '../config/db';
import { assertRestrictedDatabaseRole } from '../security/database-role';

async function main(): Promise<void> {
  try {
    await assertRestrictedDatabaseRole(pool);
    console.log('Runtime database role and browser grants passed the privilege check.');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Unsafe application database configuration:')) {
      console.error(error.message);
    } else {
      console.error('Runtime database role check could not complete. Verify database connectivity and schema.');
    }
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
