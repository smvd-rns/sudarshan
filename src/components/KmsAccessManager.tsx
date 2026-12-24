"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle,
  AlertCircle,
  Loader2,
  Mail,
  Plus,
  Save,
  Search,
  Shield,
  Users,
  UserPlus,
  Globe,
  X,
} from "lucide-react";
import { clearKmsAccessCache } from "@/hooks/useKmsAccess";

interface KmsAccessManagerProps {
  session: any;
  users?: any[];
}

type AccessMode = "all" | "bcdb" | "selected" | "bcdb_and_selected";

export default function KmsAccessManager({ session, users = [] }: KmsAccessManagerProps) {
  const [accessMode, setAccessMode] = useState<AccessMode>("bcdb");
  const [allowedEmails, setAllowedEmails] = useState<string[]>([]);
  const [emailInput, setEmailInput] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [availableUsers, setAvailableUsers] = useState<any[]>(users);
  const [searchedUsers, setSearchedUsers] = useState<any[] | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tableMissing, setTableMissing] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (users && users.length > 0) {
      setAvailableUsers(users);
    }
  }, [users]);

  useEffect(() => {
    const fetchSettingsAndUsers = async () => {
      if (!session?.access_token) return;
      setLoading(true);
      try {
        const res = await fetch("/api/admin/kms-access", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json();
        if (res.ok) {
          setAccessMode((data.access_mode as AccessMode) || "bcdb");
          setAllowedEmails(Array.isArray(data.allowed_emails) ? data.allowed_emails : []);
          setTableMissing(!!data.tableMissing);
        } else {
          setStatus({ type: "error", message: data.error || "Failed to load KMS access settings" });
        }
      } catch (err: any) {
        setStatus({ type: "error", message: err?.message || "Failed to load settings" });
      } finally {
        setLoading(false);
      }

      if (!users || users.length === 0) {
        setLoadingUsers(true);
        try {
          const usersRes = await fetch("/api/admin/users", {
            cache: "no-store",
            headers: { Authorization: `Bearer ${session.access_token}` },
          });
          if (usersRes.ok) {
            const usersData = await usersRes.json();
            setAvailableUsers(Array.isArray(usersData.profiles) ? usersData.profiles : []);
          }
        } catch {
          // Ignore user list fetch error
        } finally {
          setLoadingUsers(false);
        }
      }
    };

    fetchSettingsAndUsers();
  }, [session?.access_token, users]);

  const addEmailsFromInput = () => {
    const parts = emailInput
      .split(/[\s,;]+/)
      .map((e) => e.toLowerCase().trim())
      .filter((e) => e.includes("@"));

    if (parts.length === 0) return;

    setAllowedEmails((prev) => Array.from(new Set([...prev, ...parts])));
    setEmailInput("");
  };

  const toggleUserEmail = (email: string) => {
    const normalized = email.toLowerCase().trim();
    if (!normalized) return;
    setAllowedEmails((prev) =>
      prev.includes(normalized)
        ? prev.filter((e) => e !== normalized)
        : [...prev, normalized]
    );
  };

  const removeEmail = (email: string) => {
    setAllowedEmails((prev) => prev.filter((e) => e !== email));
  };

  useEffect(() => {
    const q = userSearch.trim();
    if (q.length < 2 || !session?.access_token) {
      setSearchedUsers(null);
      return;
    }

    const timer = setTimeout(async () => {
      setLoadingUsers(true);
      try {
        const res = await fetch(`/api/admin/kms-access?search=${encodeURIComponent(q)}`, {
          cache: "no-store",
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (res.ok) {
          const data = await res.json();
          setSearchedUsers(Array.isArray(data.users) ? data.users : []);
        }
      } catch {
        // Ignore search errors
      } finally {
        setLoadingUsers(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [userSearch, session?.access_token]);

  const filteredUsers = useMemo(() => {
    if (searchedUsers !== null) {
      return searchedUsers;
    }
    const q = userSearch.trim().toLowerCase();
    const list = availableUsers.filter((u) => u?.email);
    if (!q) return list.slice(0, 12);
    return list
      .filter(
        (u) =>
          (u.email || "").toLowerCase().includes(q) ||
          (u.full_name || "").toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [availableUsers, searchedUsers, userSearch]);

  const handleSave = async () => {
    if (!session?.access_token) return;
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/admin/kms-access", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          access_mode: accessMode,
          allowed_emails: allowedEmails,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.tableMissing) setTableMissing(true);
        setStatus({ type: "error", message: data.error || "Failed to save settings" });
      } else {
        clearKmsAccessCache();
        setAllowedEmails(Array.isArray(data.allowed_emails) ? data.allowed_emails : allowedEmails);
        setTableMissing(false);
        setStatus({
          type: "success",
          message: "KMS Portal access settings saved successfully.",
        });
      }
    } catch (err: any) {
      setStatus({ type: "error", message: err?.message || "Failed to save settings" });
    } finally {
      setSaving(false);
    }
  };

  const isAll = accessMode === "all";
  const isBcdb = accessMode === "bcdb" || accessMode === "bcdb_and_selected";
  const isSelected = accessMode === "selected" || accessMode === "bcdb_and_selected";

  const toggleBcdb = () => {
    if (accessMode === "all") setAccessMode("bcdb");
    else if (accessMode === "selected") setAccessMode("bcdb_and_selected");
    else if (accessMode === "bcdb_and_selected") setAccessMode("selected");
  };

  const toggleSelected = () => {
    if (accessMode === "all") setAccessMode("selected");
    else if (accessMode === "bcdb") setAccessMode("bcdb_and_selected");
    else if (accessMode === "bcdb_and_selected") setAccessMode("bcdb");
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-orange-600" />
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border-2 border-slate-200 shadow-xl p-4 sm:p-5 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-devo-950 uppercase tracking-tight">
            KMS Portal Access Control
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
            Control who can see and access <span className="font-bold text-slate-700">KMS - Raise Prasadam Count</span> (https://kms.iskconpune.com/profile).
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-orange-600 hover:bg-orange-700 disabled:opacity-60 text-white rounded-2xl text-xs font-black uppercase tracking-widest shadow-lg shadow-orange-100 transition-all active:scale-95"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? "Saving..." : "Save Access Settings"}
        </button>
      </div>

      {tableMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
          <div className="font-black uppercase tracking-wider flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600" />
            Database Setup Required
          </div>
          <p className="font-medium">
            Please run <code className="bg-amber-100 px-1.5 py-0.5 rounded font-bold">portal_access_settings.sql</code> in your Supabase SQL Editor once so settings can be saved.
          </p>
        </div>
      )}

      {status && (
        <div
          className={`p-4 rounded-2xl border flex items-center gap-3 text-xs font-bold ${
            status.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-red-50 border-red-200 text-red-800"
          }`}
        >
          {status.type === "success" ? (
            <CheckCircle className="w-4 h-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
          )}
          <span>{status.message}</span>
        </div>
      )}

      {/* Access Mode Selector */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 font-medium">
            Tip: You can enable <span className="font-bold text-slate-700">both BCDB Group and Selected Users</span> together.
          </span>
          {accessMode === "bcdb_and_selected" && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-100 text-orange-800 text-[11px] font-black uppercase tracking-wider">
              <CheckCircle className="w-3.5 h-3.5 text-orange-600" />
              BCDB Group + Selected Users Active
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => setAccessMode("all")}
            className={`p-5 rounded-2xl border-2 text-left transition-all ${
              isAll
                ? "border-orange-600 bg-orange-50/60 shadow-md"
                : "border-slate-200 hover:border-slate-300 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isAll ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                  <Globe className="w-4 h-4" />
                </div>
                <span className="text-sm font-black uppercase tracking-wider text-slate-800">All Users</span>
              </div>
              {isAll && <CheckCircle className="w-4 h-4 text-orange-600 shrink-0" />}
            </div>
            <p className="text-xs text-slate-500 font-medium">
              Every logged-in user can see and open the KMS Portal.
            </p>
          </button>

          <button
            type="button"
            onClick={toggleBcdb}
            className={`p-5 rounded-2xl border-2 text-left transition-all ${
              isBcdb
                ? "border-orange-600 bg-orange-50/60 shadow-md"
                : "border-slate-200 hover:border-slate-300 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isBcdb ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                  <Users className="w-4 h-4" />
                </div>
                <span className="text-sm font-black uppercase tracking-wider text-slate-800">BCDB Group</span>
              </div>
              {isBcdb && <CheckCircle className="w-4 h-4 text-orange-600 shrink-0" />}
            </div>
            <p className="text-xs text-slate-500 font-medium">
              Verified BCDB Ashram members &amp; admins can access.
            </p>
          </button>

          <button
            type="button"
            onClick={toggleSelected}
            className={`p-5 rounded-2xl border-2 text-left transition-all ${
              isSelected
                ? "border-orange-600 bg-orange-50/60 shadow-md"
                : "border-slate-200 hover:border-slate-300 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isSelected ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                  <Shield className="w-4 h-4" />
                </div>
                <span className="text-sm font-black uppercase tracking-wider text-slate-800">Selected Users</span>
              </div>
              {isSelected && <CheckCircle className="w-4 h-4 text-orange-600 shrink-0" />}
            </div>
            <p className="text-xs text-slate-500 font-medium">
              Specific email IDs listed below can see and open it (can combine with BCDB).
            </p>
          </button>
        </div>
      </div>

      {/* Selected Emails Editor */}
      {isSelected && (
        <div className="bg-slate-50 rounded-2xl border border-slate-200 p-5 space-y-5">
          <div>
            <label className="block text-[11px] font-black uppercase tracking-widest text-slate-500 mb-2">
              Add Email IDs (comma or space separated)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addEmailsFromInput();
                    }
                  }}
                  placeholder="user1@gmail.com, user2@iskconpune.com"
                  className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-700 outline-none focus:border-orange-500"
                />
              </div>
              <button
                type="button"
                onClick={addEmailsFromInput}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-all"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>
          </div>

          {/* Current Allowed Emails */}
          <div>
            <div className="text-[11px] font-black uppercase tracking-widest text-slate-500 mb-2">
              Allowed Emails ({allowedEmails.length})
            </div>
            {allowedEmails.length === 0 ? (
              <p className="text-xs text-slate-400 italic">
                {accessMode === "bcdb_and_selected"
                  ? "No extra email IDs added yet. Verified BCDB Ashram members & admins still have access."
                  : "No email IDs added yet. Nobody will see the KMS Portal until at least one email is added."}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {allowedEmails.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-orange-200 text-orange-900 rounded-xl text-xs font-bold shadow-xs"
                  >
                    {email}
                    <button
                      type="button"
                      onClick={() => removeEmail(email)}
                      className="text-orange-400 hover:text-red-600 transition-colors"
                      title="Remove email"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Quick Pick from Registered Users */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-widest text-slate-500">
                Search &amp; Pick Registered Users
              </span>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search name or email..."
                  className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700 outline-none focus:border-orange-500"
                />
              </div>
            </div>

            {loadingUsers ? (
              <div className="py-4 flex items-center gap-2 text-xs text-slate-400 font-medium">
                <Loader2 className="w-4 h-4 animate-spin text-orange-500" />
                Loading registered users...
              </div>
            ) : filteredUsers.length === 0 ? (
              <p className="text-xs text-slate-400 italic">No matching users found.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                {filteredUsers.map((u) => {
                  const email = (u.email || "").toLowerCase().trim();
                  const isSelected = allowedEmails.includes(email);
                  return (
                    <button
                      key={u.id || email}
                      type="button"
                      onClick={() => toggleUserEmail(email)}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-left transition-all ${
                        isSelected
                          ? "bg-orange-50 border-orange-400 text-orange-900"
                          : "bg-white border-slate-200 hover:border-slate-300 text-slate-700"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">{u.initiated_name || u.full_name || "Unnamed User"}</div>
                        <div className="text-[10px] text-slate-500 truncate">{email}</div>
                      </div>
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-lg shrink-0 ${
                          isSelected ? "bg-orange-600 text-white" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {isSelected ? "Added" : "Add"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
