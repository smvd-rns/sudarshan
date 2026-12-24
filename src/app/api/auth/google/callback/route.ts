import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME, findOrCreateGoogleUser } from '@/lib/auth-server';

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const loginErrorUrl = (msg: string) =>
    NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(msg)}`);

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const errorParam = req.nextUrl.searchParams.get('error');
  const savedState = req.cookies.get('google_oauth_state')?.value;
  const nextPath = req.cookies.get('google_oauth_next')?.value || '/';
  const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';

  if (errorParam) {
    return loginErrorUrl(`Google sign-in cancelled: ${errorParam}`);
  }
  if (!code || !state || !savedState || state !== savedState) {
    return loginErrorUrl('Invalid or expired OAuth state. Please try again.');
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return loginErrorUrl('Google OAuth is not configured on the server.');
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
    if (!tokenRes.ok || !tokenJson.access_token) {
      return loginErrorUrl(tokenJson.error_description || 'Failed to exchange Google auth code.');
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const profile = (await userRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!userRes.ok || !profile.email) {
      return loginErrorUrl('Unable to retrieve email from Google account.');
    }

    const session = await findOrCreateGoogleUser({
      email: profile.email,
      name: profile.name,
      picture: profile.picture,
      sub: profile.sub,
    });

    const res = NextResponse.redirect(`${origin}${safeNext}`);
    res.cookies.set(SESSION_COOKIE_NAME, session.access_token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: session.expires_in,
    });
    res.cookies.delete('google_oauth_state');
    res.cookies.delete('google_oauth_next');
    return res;
  } catch (err: unknown) {
    const e = err as { message?: string };
    return loginErrorUrl(e.message || 'Google login failed.');
  }
}
