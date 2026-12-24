"use client";

import { useEffect, useState } from "react";
import { Database, Zap, Loader2, RefreshCw } from "lucide-react";

type CacheMode = "memory" | "redis";

export default function CacheModeToggle() {
  const [mode, setMode] = useState<CacheMode>("memory");
  const [redisConfigured, setRedisConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    fetch("/api/admin/cache-mode", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 403 || res.status === 401) {
          setHidden(true);
          return;
        }
        const data = await res.json();
        if (data?.mode === "redis" || data?.mode === "memory") {
          setMode(data.mode);
        }
        setRedisConfigured(!!data?.redisConfigured);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const updateMode = async (nextMode: CacheMode, clearCache = false) => {
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/admin/cache-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode, clearCache }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus(data.error || "Failed to update cache mode");
      } else {
        setMode(data.mode);
        setStatus(
          clearCache
            ? `Cache cleared (${data.mode === "redis" ? "Redis" : "Direct / In-Memory"})`
            : `Switched to ${data.mode === "redis" ? "Redis Cache" : "Direct DB + In-Memory Cache"}`
        );
      }
    } catch {
      setStatus("Network error while saving");
    } finally {
      setSaving(false);
    }
  };

  if (hidden || loading) return null;

  return (
    <div className="max-w-7xl mx-auto px-4 mb-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-orange-200/70 bg-gradient-to-r from-orange-50/80 via-white to-indigo-50/60 px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
            mode === "redis" ? "bg-indigo-600 text-white" : "bg-emerald-600 text-white"
          }`}>
            {mode === "redis" ? <Zap className="w-4 h-4" /> : <Database className="w-4 h-4" />}
          </div>
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-slate-800">
              Data Cache Mode:{" "}
              <span className={mode === "redis" ? "text-indigo-700" : "text-emerald-700"}>
                {mode === "redis" ? "Remote Redis" : "Direct DB + In-Memory"}
              </span>
            </p>
            <p className="text-[11px] text-slate-500 font-medium">
              {status ||
                (mode === "redis"
                  ? "Using Upstash Redis cache for shared multi-instance caching."
                  : "Fastest for self-hosted local PostgreSQL (zero external Redis calls).")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => updateMode("memory")}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                mode === "memory"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Direct
            </button>
            <button
              type="button"
              disabled={saving || !redisConfigured}
              title={!redisConfigured ? "Redis credentials not configured" : "Use Upstash Redis cache"}
              onClick={() => updateMode("redis")}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all disabled:opacity-40 ${
                mode === "redis"
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Redis
            </button>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => updateMode(mode, true)}
            title="Clear in-memory cache"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-600 transition-all"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Clear</span>
          </button>
        </div>
      </div>
    </div>
  );
}
