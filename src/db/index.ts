import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

// Add global connection pool caching to persist across hot-reloads
declare global {
  var _postgresPool: Pool | undefined;
}

// Function to create or retrieve the connection pool.
export const createPool = () => {
  if (!global._postgresPool) {
    const connectionString = process.env.DATABASE_URL;
    const isLocalConnection = Boolean(
      connectionString && (connectionString.includes('localhost') || connectionString.includes('127.0.0.1'))
    );
    const sslRejectUnauthorized = process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true';
    const sslCa = process.env.PG_SSL_CA?.trim();

    global._postgresPool = connectionString
      ? new Pool({
          connectionString,
          ssl: isLocalConnection
            ? false
            : {
                rejectUnauthorized: sslRejectUnauthorized || Boolean(sslCa),
                ...(sslCa ? { ca: sslCa } : {}),
              },
          max: 10,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 15000,
        })
      : new Pool({
          host: process.env.SQL_HOST,
          user: process.env.SQL_USER,
          password: process.env.SQL_PASSWORD,
          database: process.env.SQL_DB_NAME,
          max: 10,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 15000,
        });

    // Prevent unhandled pool-level errors from crashing the application
    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

// Initialize Drizzle with the pool and schema.
export const pool = createPool();
export const db = drizzle(pool, { schema });
