"use client";

import React, { useEffect, useState } from "react";

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days cache
const REVALIDATE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes before background refresh

interface StoreAccessCacheObj {
  userId?: string;
  hasAccess: boolean;
  isAdmin: boolean;
  updatedAt: number;
}

let globalStoreAccessCache: StoreAccessCacheObj | null = null;
const inflightStoreAccess = new Map<string, Promise<StoreAccessCacheObj | null>>();

function readCachedAccess(currentUserId?: string): StoreAccessCacheObj | null {
  if (typeof window === "undefined" || !currentUserId) return null;

  try {
    // Purge legacy v1 caches that may contain stale permissions
    if (localStorage.getItem("store_access_v") !== "2") {
      Object.keys(localStorage).forEach(k => {
        if (k.startsWith("store_access_")) localStorage.removeItem(k);
      });
      localStorage.setItem("store_access_v", "2");
      return null;
    }

    // Strictly check user-specific cache
    const userCached = localStorage.getItem(`store_access_${currentUserId}`);
    if (userCached) {
      const parsed = JSON.parse(userCached);
      if (typeof parsed === "boolean") {
        return { userId: currentUserId, hasAccess: parsed, isAdmin: false, updatedAt: 0 };
      }
      if (parsed && typeof parsed === "object" && typeof parsed.hasAccess === "boolean") {
        const isFresh = !parsed.updatedAt || (Date.now() - parsed.updatedAt < CACHE_TTL_MS);
        if (isFresh) {
          return {
            userId: currentUserId,
            hasAccess: parsed.hasAccess,
            isAdmin: !!parsed.isAdmin,
            updatedAt: parsed.updatedAt || 0,
          };
        }
      }
    }
  } catch (e) {
    // Ignore parse errors
  }

  return null;
}

export function useStoreAccess(session: any) {
  const currentUserId = session?.user?.id;
  const accessToken = session?.access_token;

  const [hasStoreAccess, setHasStoreAccess] = useState<boolean>(false);
  const [isStoreAdmin, setIsStoreAdmin] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;

    if (!currentUserId || !accessToken) {
      return;
    }

    // Synchronously set cached values after mount to avoid SSR hydration mismatch
    const activeCache =
      globalStoreAccessCache && globalStoreAccessCache.userId === currentUserId
        ? globalStoreAccessCache
        : readCachedAccess(currentUserId);

    if (activeCache) {
      globalStoreAccessCache = activeCache;
      setHasStoreAccess(activeCache.hasAccess);
      setIsStoreAdmin(activeCache.isAdmin);

      // Skip network call if revalidated recently (within 5 minutes)
      if (activeCache.updatedAt && Date.now() - activeCache.updatedAt < REVALIDATE_INTERVAL_MS) {
        return;
      }
    }

    const checkAccess = async () => {
      let promise = inflightStoreAccess.get(currentUserId);
      if (!promise) {
        promise = (async () => {
          try {
            const res = await fetch('/api/store/auth', {
              cache: 'no-store',
              headers: {
                'Authorization': `Bearer ${accessToken}`
              }
            });
            if (!res.ok) return null;
            const data = await res.json();
            const cacheObj: StoreAccessCacheObj = {
              userId: currentUserId,
              hasAccess: !!data.access,
              isAdmin: !!data.storeUser?.is_store_admin,
              updatedAt: Date.now()
            };
            globalStoreAccessCache = cacheObj;
            try {
              localStorage.setItem(`store_access_${currentUserId}`, JSON.stringify(cacheObj));
              localStorage.removeItem("store_access_last_known");
            } catch {
              // ignore localStorage errors
            }
            return cacheObj;
          } catch {
            return null;
          } finally {
            inflightStoreAccess.delete(currentUserId);
          }
        })();
        inflightStoreAccess.set(currentUserId, promise);
      }

      const result = await promise;
      if (mounted && result) {
        setHasStoreAccess(result.hasAccess);
        setIsStoreAdmin(result.isAdmin);
      }
    };

    checkAccess();
    return () => { mounted = false; };
  }, [currentUserId, accessToken]); // Only re-run when user ID or token actually changes

  return { hasStoreAccess, isStoreAdmin };
}


export function clearStoreAccessCache(userId?: string) {
  globalStoreAccessCache = null;
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("store_access_last_known");
      if (userId) {
        localStorage.removeItem(`store_access_${userId}`);
      }
    } catch {}
  }
}


