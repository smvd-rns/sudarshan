import { Pool, QueryResult, QueryResultRow, types } from 'pg';

// Return PostgreSQL DATE (OID 1082) as raw 'YYYY-MM-DD' string (matches Supabase/PostgREST)
types.setTypeParser(1082, (val: string) => val);

const globalForPg = globalThis as unknown as {
  pgPool?: Pool;
};

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is not set in environment variables');
}

export const db =
  globalForPg.pgPool ??
  new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    options: '-c search_path=sudarshan,public,extensions',
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPg.pgPool = db;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return db.query<T>(text, params);
}
