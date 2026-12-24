import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { redis } from '@/lib/redis';
import { CacheMode, clearMemoryCache, getCacheMode, setCacheMode } from '@/lib/cache';
import { getUserFromToken } from '@/lib/auth-utils';
import { SESSION_COOKIE_NAME, getSessionFromToken } from '@/lib/auth-server';

async function isAdminRequest(req: NextRequest): Promise<boolean> {
  let userId = getUserFromToken(req)?.id ?? null;
  if (!userId) {
    const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const session = await getSessionFromToken(cookieToken);
    userId = session?.user.id ?? null;
  }
  if (!userId) return false;

  const res = await query<{ role: number | null; roles: unknown }>(
    `SELECT role, roles FROM sudarshan.profiles WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) return false;
  const roleList = (Array.isArray(row.roles) ? row.roles : [row.role])
    .filter((r) => r !== null && r !== undefined)
    .map(Number);
  return roleList.includes(1);
}

export async function GET(req: NextRequest) {
  const allowed = await isAdminRequest(req);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden — Admin only' }, { status: 403 });
  }

  try {
    const dbRes = await query<{ access_mode: string; updated_at: string }>(
      `SELECT access_mode, updated_at FROM sudarshan.portal_access_settings WHERE id = 'cache_mode' LIMIT 1`
    );
    const savedMode = dbRes.rows[0]?.access_mode === 'redis' ? 'redis' : getCacheMode();
    if (savedMode !== getCacheMode()) {
      setCacheMode(savedMode);
    }

    return NextResponse.json({
      mode: getCacheMode(),
      redisConfigured: !!redis,
      updatedAt: dbRes.rows[0]?.updated_at ?? null,
    });
  } catch {
    return NextResponse.json({
      mode: getCacheMode(),
      redisConfigured: !!redis,
      updatedAt: null,
    });
  }
}

export async function POST(req: NextRequest) {
  const allowed = await isAdminRequest(req);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden — Admin only' }, { status: 403 });
  }

  try {
    const body = (await req.json()) as { mode?: string; clearCache?: boolean };
    const requested: CacheMode = body.mode === 'redis' ? 'redis' : 'memory';

    if (requested === 'redis' && !redis) {
      return NextResponse.json(
        { error: 'Redis credentials are not configured in .env.local' },
        { status: 400 }
      );
    }

    setCacheMode(requested);
    if (body.clearCache) {
      clearMemoryCache();
    }

    await query(
      `INSERT INTO sudarshan.portal_access_settings (id, access_mode, allowed_emails, updated_at)
       VALUES ('cache_mode', $1, ARRAY[]::text[], now())
       ON CONFLICT (id) DO UPDATE SET access_mode = EXCLUDED.access_mode, updated_at = now()`,
      [requested]
    );

    return NextResponse.json({
      ok: true,
      mode: getCacheMode(),
      redisConfigured: !!redis,
    });
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json({ error: e.message || 'Failed to update cache mode' }, { status: 500 });
  }
}
