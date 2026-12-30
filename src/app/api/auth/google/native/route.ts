import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, findOrCreateGoogleUser } from '@/lib/auth-server';

interface GoogleTokenInfo {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  iss?: string;
  exp?: string;
  error_description?: string;
}

export async function POST(req: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json({ error: 'GOOGLE_CLIENT_ID is not configured' }, { status: 500 });
  }

  let idToken = '';
  try {
    const body = (await req.json()) as { idToken?: string };
    idToken = typeof body?.idToken === 'string' ? body.idToken.trim() : '';
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  if (!idToken) {
    return NextResponse.json({ error: 'Missing Google ID token' }, { status: 400 });
  }

  try {
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { cache: 'no-store' }
    );
    const profile = (await verifyRes.json()) as GoogleTokenInfo;

    if (!verifyRes.ok) {
      return NextResponse.json(
        { error: profile.error_description || 'Invalid Google ID token' },
        { status: 401 }
      );
    }

    const validIss =
      profile.iss === 'https://accounts.google.com' || profile.iss === 'accounts.google.com';
    const isVerified = profile.email_verified === true || profile.email_verified === 'true';

    if (!validIss || profile.aud !== clientId) {
      return NextResponse.json({ error: 'Google token audience mismatch' }, { status: 401 });
    }
    if (!profile.email || !isVerified) {
      return NextResponse.json({ error: 'Google account email is not verified' }, { status: 401 });
    }

    const session = await findOrCreateGoogleUser({
      email: profile.email,
      name: profile.name,
      picture: profile.picture,
      sub: profile.sub,
    });

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE_NAME, session.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: session.expires_in,
    });
    return res;
  } catch (err: unknown) {
    const e = err as { message?: string };
    return NextResponse.json(
      { error: e.message || 'Native Google login failed' },
      { status: 500 }
    );
  }
}
