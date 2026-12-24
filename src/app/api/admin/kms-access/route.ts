import { NextRequest, NextResponse } from "next/server";
import { getUserFromToken } from "@/lib/auth-utils";
import { createClient } from '@/lib/local-db-client';
import { query } from '@/lib/db';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function verifySuperAdmin(req: NextRequest) {
  const user = getUserFromToken(req);
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, role, roles")
    .eq("id", user.id)
    .single();

  if (!profile) return null;

  const roles = Array.isArray(profile.roles)
    ? profile.roles
    : [profile.role].filter((r) => r != null);

  return roles.includes(1) ? user.id : null;
}

export async function GET(req: NextRequest) {
  try {
    const adminId = await verifySuperAdmin(req);
    if (!adminId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const search = req.nextUrl.searchParams.get("search")?.trim();
    if (search !== undefined && search !== null && req.nextUrl.searchParams.has("search")) {
      if (!search) {
        return NextResponse.json({ users: [] });
      }
      const safeQ = search.replace(/[,%()]/g, " ").trim();
      const [profilesRes, bcdbRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, email, full_name")
          .or(`email.ilike.%${safeQ}%,full_name.ilike.%${safeQ}%`)
          .limit(25),
        supabase
          .from("bcdb")
          .select("id, email_id, legal_name, initiated_name")
          .or(`email_id.ilike.%${safeQ}%,legal_name.ilike.%${safeQ}%,initiated_name.ilike.%${safeQ}%`)
          .limit(25),
      ]);

      const merged = new Map<string, { id: string; email: string; full_name: string }>();

      for (const p of profilesRes.data || []) {
        const email = (p.email || "").toLowerCase().trim();
        if (email) {
          merged.set(email, {
            id: p.id,
            email,
            full_name: p.full_name || email,
          });
        }
      }

      for (const b of bcdbRes.data || []) {
        const email = (b.email_id || "").toLowerCase().trim();
        if (email && !merged.has(email)) {
          merged.set(email, {
            id: `bcdb-${b.id}`,
            email,
            full_name: b.initiated_name || b.legal_name || email,
          });
        }
      }

      return NextResponse.json({ users: Array.from(merged.values()).slice(0, 30) });
    }

    const { data, error } = await supabase
      .from("portal_access_settings")
      .select("access_mode, allowed_emails, updated_at")
      .eq("id", "kms_portal")
      .maybeSingle();

    if (error) {
      // Table might not exist yet
      if (error.code === "42P01" || error.message?.includes("does not exist")) {
        return NextResponse.json({
          access_mode: "bcdb",
          allowed_emails: [],
          tableMissing: true,
        });
      }
      throw error;
    }

    return NextResponse.json({
      access_mode: data?.access_mode || "bcdb",
      allowed_emails: Array.isArray(data?.allowed_emails) ? data.allowed_emails : [],
      updated_at: data?.updated_at || null,
      tableMissing: false,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminId = await verifySuperAdmin(req);
    if (!adminId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const accessMode = body?.access_mode;
    const rawEmails: string[] = Array.isArray(body?.allowed_emails) ? body.allowed_emails : [];

    if (!["all", "bcdb", "selected", "bcdb_and_selected"].includes(accessMode)) {
      return NextResponse.json({ error: "Invalid access_mode" }, { status: 400 });
    }

    const normalizedEmails = Array.from(
      new Set(
        rawEmails
          .map((e) => String(e).toLowerCase().trim())
          .filter((e) => e.includes("@"))
      )
    );

    const payload = {
      id: "kms_portal",
      access_mode: accessMode,
      allowed_emails: normalizedEmails,
      updated_at: new Date().toISOString(),
    };

    let { data, error } = await supabase
      .from("portal_access_settings")
      .upsert(payload, { onConflict: "id" })
      .select()
      .single();

    // Auto-update old CHECK constraint if DB still only allows ('all', 'bcdb', 'selected')
    if (
      error &&
      (error.code === "23514" ||
        error.message?.includes("portal_access_settings_access_mode_check") ||
        error.message?.includes("check constraint"))
    ) {
      try {
        await query(
          `ALTER TABLE public.portal_access_settings
             DROP CONSTRAINT IF EXISTS portal_access_settings_access_mode_check;`
        );
        await query(
          `ALTER TABLE public.portal_access_settings
             ADD CONSTRAINT portal_access_settings_access_mode_check
             CHECK (access_mode IN ('all', 'bcdb', 'selected', 'bcdb_and_selected'));`
        );
        const retry = await supabase
          .from("portal_access_settings")
          .upsert(payload, { onConflict: "id" })
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      } catch {
        // Keep original error if constraint update fails
      }
    }

    if (error) {
      if (error.code === "42P01" || error.message?.includes("does not exist")) {
        return NextResponse.json(
          { error: "Database table portal_access_settings does not exist yet. Please run portal_access_settings.sql in Supabase.", tableMissing: true },
          { status: 400 }
        );
      }
      if (error.code === "23514" || error.message?.includes("check constraint")) {
        return NextResponse.json(
          { error: "Database constraint needs to be updated for 'bcdb_and_selected'. Please run the updated portal_access_settings.sql in Supabase SQL Editor." },
          { status: 400 }
        );
      }
      throw error;
    }

    return NextResponse.json({
      access_mode: data.access_mode,
      allowed_emails: data.allowed_emails,
      updated_at: data.updated_at,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
