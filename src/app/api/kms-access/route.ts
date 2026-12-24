import { NextRequest, NextResponse } from "next/server";
import { getUserFromToken } from "@/lib/auth-utils";
import { createClient } from '@/lib/local-db-client';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: NextRequest) {
  try {
    const user = getUserFromToken(req);
    if (!user) {
      return NextResponse.json({ hasAccess: false, access_mode: "bcdb" }, { status: 401 });
    }

    const { data: setting, error } = await supabase
      .from("portal_access_settings")
      .select("access_mode, allowed_emails")
      .eq("id", "kms_portal")
      .maybeSingle();

    // Graceful fallback if table hasn't been created yet
    const accessMode: "all" | "bcdb" | "selected" | "bcdb_and_selected" =
      !error && setting?.access_mode ? setting.access_mode : "bcdb";
    const allowedEmails: string[] = Array.isArray(setting?.allowed_emails)
      ? setting.allowed_emails.map((e: string) => e.toLowerCase().trim())
      : [];

    if (accessMode === "all") {
      return NextResponse.json({ hasAccess: true, access_mode: accessMode });
    }

    const userEmail = (user.email || "").toLowerCase().trim();

    if (accessMode === "selected") {
      const hasAccess = !!userEmail && allowedEmails.includes(userEmail);
      return NextResponse.json({ hasAccess, access_mode: accessMode });
    }

    if (accessMode === "bcdb_and_selected" && userEmail && allowedEmails.includes(userEmail)) {
      return NextResponse.json({ hasAccess: true, access_mode: accessMode });
    }

    // "bcdb" or "bcdb_and_selected" (fallback to BCDB & admin check)
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, roles, email")
      .eq("id", user.id)
      .maybeSingle();

    const roles = Array.isArray(profile?.roles)
      ? profile.roles
      : [profile?.role].filter((r) => r != null);

    if (roles.includes(1) || roles.includes(5)) {
      return NextResponse.json({ hasAccess: true, access_mode: accessMode });
    }

    const emailToCheck = (profile?.email || userEmail).toLowerCase().trim();

    if (
      accessMode === "bcdb_and_selected" &&
      ((userEmail && allowedEmails.includes(userEmail)) ||
        (emailToCheck && allowedEmails.includes(emailToCheck)))
    ) {
      return NextResponse.json({ hasAccess: true, access_mode: accessMode });
    }

    if (!emailToCheck) {
      return NextResponse.json({ hasAccess: false, access_mode: accessMode });
    }

    if (accessMode === "bcdb_and_selected" && allowedEmails.includes(emailToCheck)) {
      return NextResponse.json({ hasAccess: true, access_mode: accessMode });
    }

    const { data: bcdbRecord } = await supabase
      .from("bcdb")
      .select("id")
      .ilike("email_id", emailToCheck)
      .limit(1)
      .maybeSingle();

    return NextResponse.json({
      hasAccess: !!bcdbRecord,
      access_mode: accessMode,
    });
  } catch (error: any) {
    console.error("[KMS Access Check Error]:", error);
    return NextResponse.json({ hasAccess: false, error: error.message }, { status: 500 });
  }
}
