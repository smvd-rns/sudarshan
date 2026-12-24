import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { query } from './db';

export const SESSION_COOKIE_NAME = 'sudarshan_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface LocalAuthUser {
  id: string;
  email: string;
  role: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  created_at: string;
}

export interface LocalSession {
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
  expires_at: number;
  user: LocalAuthUser;
}

function getSecret(): string {
  return process.env.SESSION_SECRET || process.env.DATABASE_URL || 'sudarshan-local-dev-secret-change-me';
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signSessionToken(payload: { sub: string; email: string; role?: string; exp: number }): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify({ ...payload, role: payload.role || 'authenticated' }));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', getSecret()).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${sig}`;
}

export function verifySessionToken(token: string): { sub: string; email: string; exp: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = base64UrlEncode(
      crypto.createHmac('sha256', getSecret()).update(`${header}.${body}`).digest()
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(base64UrlDecode(body)) as { sub: string; email: string; exp: number };
    if (!payload.sub || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

interface DbAuthUserRow {
  id: string;
  email: string;
  encrypted_password: string | null;
  role: string | null;
  raw_user_meta_data: Record<string, unknown> | null;
  raw_app_meta_data: Record<string, unknown> | null;
  created_at: string;
}

function toPublicUser(row: DbAuthUserRow): LocalAuthUser {
  return {
    id: row.id,
    email: row.email,
    role: row.role || 'authenticated',
    user_metadata: row.raw_user_meta_data || {},
    app_metadata: row.raw_app_meta_data || {},
    created_at: row.created_at,
  };
}

export function createSessionForUser(user: LocalAuthUser): LocalSession {
  const expires_at = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const access_token = signSessionToken({ sub: user.id, email: user.email, exp: expires_at });
  return {
    access_token,
    token_type: 'bearer',
    expires_in: SESSION_TTL_SECONDS,
    expires_at,
    user,
  };
}

export async function getUserById(id: string): Promise<LocalAuthUser | null> {
  const res = await query<DbAuthUserRow>(
    `SELECT id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at
     FROM sudarshan.auth_users WHERE id = $1 LIMIT 1`,
    [id]
  );
  return res.rows[0] ? toPublicUser(res.rows[0]) : null;
}

export async function verifyPasswordLogin(email: string, password: string): Promise<LocalSession | null> {
  const normalized = email.trim().toLowerCase();
  const res = await query<DbAuthUserRow>(
    `SELECT id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at
     FROM sudarshan.auth_users WHERE lower(email) = $1 LIMIT 1`,
    [normalized]
  );
  const row = res.rows[0];
  if (!row || !row.encrypted_password) return null;

  // Supabase stores bcrypt hashes ($2a$/$2b$/$2y$); bcryptjs verifies $2a$/$2b$ directly.
  const normalizedHash = row.encrypted_password.replace(/^\$2y\$/, '$2b$');
  const ok = await bcrypt.compare(password, normalizedHash);
  if (!ok) return null;

  return createSessionForUser(toPublicUser(row));
}

export async function createLocalUser(params: {
  email: string;
  password: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
}): Promise<LocalAuthUser> {
  const id = crypto.randomUUID();
  const normalized = params.email.trim().toLowerCase();
  const hash = await bcrypt.hash(params.password, 10);
  const now = new Date().toISOString();

  const res = await query<DbAuthUserRow>(
    `INSERT INTO sudarshan.auth_users (
       id, email, encrypted_password, email_confirmed_at, role, aud,
       raw_user_meta_data, raw_app_meta_data, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, 'authenticated', 'authenticated', $5::jsonb, $6::jsonb, $4, $4)
     RETURNING id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at`,
    [
      id,
      normalized,
      hash,
      now,
      JSON.stringify(params.user_metadata || {}),
      JSON.stringify(params.app_metadata || { provider: 'email', providers: ['email'] }),
    ]
  );
  return toPublicUser(res.rows[0]);
}

export async function listLocalUsers(): Promise<LocalAuthUser[]> {
  const res = await query<DbAuthUserRow>(
    `SELECT id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at
     FROM sudarshan.auth_users ORDER BY created_at DESC LIMIT 2000`
  );
  return res.rows.map(toPublicUser);
}

export async function deleteLocalUser(id: string): Promise<void> {
  await query(`DELETE FROM sudarshan.auth_users WHERE id = $1`, [id]);
}

export async function findOrCreateGoogleUser(params: {
  email: string;
  name?: string;
  picture?: string;
  sub?: string;
}): Promise<LocalSession> {
  const normalized = params.email.trim().toLowerCase();
  const existing = await query<DbAuthUserRow>(
    `SELECT id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at
     FROM sudarshan.auth_users WHERE lower(email) = $1 LIMIT 1`,
    [normalized]
  );

  let row = existing.rows[0];
  if (!row) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const meta = {
      full_name: params.name || '',
      name: params.name || '',
      avatar_url: params.picture || '',
      picture: params.picture || '',
      email: normalized,
      email_verified: true,
      provider_id: params.sub || '',
    };
    const appMeta = { provider: 'google', providers: ['google'] };
    const inserted = await query<DbAuthUserRow>(
      `INSERT INTO sudarshan.auth_users (
         id, email, email_confirmed_at, role, aud,
         raw_user_meta_data, raw_app_meta_data, created_at, updated_at
       ) VALUES ($1, $2, $3, 'authenticated', 'authenticated', $4::jsonb, $5::jsonb, $3, $3)
       RETURNING id, email, encrypted_password, role, raw_user_meta_data, raw_app_meta_data, created_at`,
      [id, normalized, now, JSON.stringify(meta), JSON.stringify(appMeta)]
    );
    row = inserted.rows[0];
  } else {
    // Update avatar/name if missing without overwriting existing fields
    const updatedMeta = {
      ...(row.raw_user_meta_data || {}),
      avatar_url: (row.raw_user_meta_data?.avatar_url as string) || params.picture || '',
      picture: (row.raw_user_meta_data?.picture as string) || params.picture || '',
      full_name: (row.raw_user_meta_data?.full_name as string) || params.name || '',
      name: (row.raw_user_meta_data?.name as string) || params.name || '',
    };
    await query(
      `UPDATE sudarshan.auth_users SET raw_user_meta_data = $2::jsonb, last_sign_in_at = now(), updated_at = now() WHERE id = $1`,
      [row.id, JSON.stringify(updatedMeta)]
    );
    row = { ...row, raw_user_meta_data: updatedMeta };
  }

  return createSessionForUser(toPublicUser(row));
}

export async function getSessionFromToken(token?: string | null): Promise<LocalSession | null> {
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const user = await getUserById(payload.sub);
  if (!user) return null;
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: Math.max(0, payload.exp - Math.floor(Date.now() / 1000)),
    expires_at: payload.exp,
    user,
  };
}

export async function updateUserPassword(
  userId: string,
  newPassword: string,
  currentPassword?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: 'New password must be at least 6 characters' };
  }

  const res = await query<{ encrypted_password: string | null; raw_app_meta_data: Record<string, unknown> | null }>(
    `SELECT encrypted_password, raw_app_meta_data FROM sudarshan.auth_users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) {
    return { ok: false, error: 'User not found' };
  }

  const providers = Array.isArray(row.raw_app_meta_data?.providers)
    ? (row.raw_app_meta_data?.providers as string[])
    : [];
  const isGoogleUser = row.raw_app_meta_data?.provider === 'google' || providers.includes('google');

  if (row.encrypted_password && (currentPassword || !isGoogleUser)) {
    if (!currentPassword) {
      return { ok: false, error: 'Current password is required' };
    }
    const normalizedHash = row.encrypted_password.replace(/^\$2y\$/, '$2b$');
    const valid = await bcrypt.compare(currentPassword, normalizedHash);
    if (!valid) {
      return { ok: false, error: 'Current password is incorrect' };
    }
  }

  const newHash = await bcrypt.hash(newPassword, 10);
  await query(
    `UPDATE sudarshan.auth_users SET encrypted_password = $2, updated_at = NOW() WHERE id = $1`,
    [userId, newHash]
  );

  return { ok: true };
}
