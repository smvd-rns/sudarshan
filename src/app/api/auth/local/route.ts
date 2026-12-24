import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  createLocalUser,
  createSessionForUser,
  deleteLocalUser,
  getSessionFromToken,
  listLocalUsers,
  updateUserPassword,
  verifyPasswordLogin,
} from '@/lib/auth-server';

function setSessionCookie(res: NextResponse, token: string, maxAge: number) {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
}

export async function GET(req: NextRequest) {
  const token =
    req.cookies.get(SESSION_COOKIE_NAME)?.value ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const session = await getSessionFromToken(token);
  return NextResponse.json({ session, user: session?.user ?? null });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body as { action: string };

    if (action === 'login') {
      const session = await verifyPasswordLogin(body.email || '', body.password || '');
      if (!session) {
        return NextResponse.json({ data: { session: null, user: null }, error: { message: 'Invalid email or password' } }, { status: 401 });
      }
      const res = NextResponse.json({ data: { session, user: session.user }, error: null });
      setSessionCookie(res, session.access_token, session.expires_in);
      return res;
    }

    if (action === 'signup') {
      const user = await createLocalUser({
        email: body.email,
        password: body.password,
        user_metadata: body.options?.data || body.user_metadata || {},
      });
      const session = createSessionForUser(user);
      const res = NextResponse.json({ data: { session, user }, error: null });
      setSessionCookie(res, session.access_token, session.expires_in);
      return res;
    }

    if (action === 'logout') {
      const res = NextResponse.json({ error: null });
      res.cookies.delete(SESSION_COOKIE_NAME);
      return res;
    }

    if (action === 'session') {
      const token =
        req.cookies.get(SESSION_COOKIE_NAME)?.value ||
        req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
      const session = await getSessionFromToken(token);
      return NextResponse.json({ data: { session, user: session?.user ?? null }, error: null });
    }

    if (action === 'changePassword') {
      const token =
        req.cookies.get(SESSION_COOKIE_NAME)?.value ||
        req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
      const session = await getSessionFromToken(token);
      if (!session?.user?.id) {
        return NextResponse.json({ data: null, error: { message: 'Unauthorized' } }, { status: 401 });
      }
      const result = await updateUserPassword(
        session.user.id,
        body.newPassword || '',
        body.currentPassword || ''
      );
      if (!result.ok) {
        return NextResponse.json({ data: null, error: { message: result.error || 'Failed to update password' } }, { status: 400 });
      }
      return NextResponse.json({ data: { success: true }, error: null });
    }

    if (action === 'admin.listUsers') {
      const users = await listLocalUsers();
      return NextResponse.json({ data: { users }, error: null });
    }

    if (action === 'admin.createUser') {
      const user = await createLocalUser({
        email: body.email,
        password: body.password || crypto.randomUUID(),
        user_metadata: body.user_metadata || {},
        app_metadata: body.app_metadata || {},
      });
      return NextResponse.json({ data: { user }, error: null });
    }

    if (action === 'admin.deleteUser') {
      await deleteLocalUser(body.id);
      return NextResponse.json({ data: {}, error: null });
    }

    return NextResponse.json({ data: null, error: { message: `Unsupported auth action: ${action}` } }, { status: 400 });
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json({ data: null, error: { message: e.message || 'Auth error' } }, { status: 500 });
  }
}
