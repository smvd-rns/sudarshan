"use client";

import React, { useEffect, useState } from "react";

const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes so admin permission updates reflect quickly

interface KmsAccessCache {
  userId: string;
  hasAccess: boolean;
  updatedAt: number;
}

let memoryCache: KmsAccessCache | null = null;
const inflightKmsAccess = new Map<string, Promise<boolean | null>>();

function readCache(userId?: string): boolean | null {
  if (typeof window === "undefined" || !userId) return null;
  if (memoryCache && memoryCache.userId === userId && Date.now() - memoryCache.updatedAt < CACHE_TTL_MS) {
    return memoryCache.hasAccess;
  }
  try {
    const raw = localStorage.getItem(`kms_access_${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.userId === userId && typeof parsed.hasAccess === "boolean") {
      if (!parsed.updatedAt || Date.now() - parsed.updatedAt < CACHE_TTL_MS) {
        memoryCache = parsed;
        return parsed.hasAccess;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCache(userId: string, hasAccess: boolean) {
  const entry: KmsAccessCache = { userId, hasAccess, updatedAt: Date.now() };
  memoryCache = entry;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(`kms_access_${userId}`, JSON.stringify(entry));
    } catch {
      // Ignore storage errors
    }
  }
}

export function clearKmsAccessCache() {
  memoryCache = null;
  if (typeof window !== "undefined") {
    try {
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith("kms_access_")) localStorage.removeItem(k);
      });
    } catch {
      // Ignore storage errors
    }
  }
}

export function useKmsAccess(session: any) {
  const userId = session?.user?.id;
  const accessToken = session?.access_token;

  const [hasKmsAccess, setHasKmsAccess] = useState<boolean>(false);
  const [kmsAccessLoading, setKmsAccessLoading] = useState<boolean>(true);
  const lastFetchedUserId = React.useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;

    if (!userId || !accessToken) {
      setHasKmsAccess(false);
      setKmsAccessLoading(false);
      return;
    }

    const cached = readCache(userId);
    if (cached !== null) {
      setHasKmsAccess(cached);
      setKmsAccessLoading(false);
      return;
    }

    setKmsAccessLoading(true);

    const fetchAccess = async () => {
      let promise = inflightKmsAccess.get(userId);
      if (!promise) {
        promise = (async () => {
          try {
            const res = await fetch("/api/kms-access", {
              cache: "no-store",
              headers: {
                Authorization: `Bearer ${accessToken}`,
              },
            });
            if (!res.ok) return false;
            const data = await res.json();
            const allowed = !!data?.hasAccess;
            writeCache(userId, allowed);
            return allowed;
          } catch {
            return null;
          } finally {
            inflightKmsAccess.delete(userId);
          }
        })();
        inflightKmsAccess.set(userId, promise);
      }

      const allowed = await promise;
      if (mounted) {
        if (allowed !== null) setHasKmsAccess(allowed);
        setKmsAccessLoading(false);
      }
    };

    fetchAccess();

    return () => {
      mounted = false;
    };
  }, [userId, accessToken]);

  return { hasKmsAccess, kmsAccessLoading };
}
