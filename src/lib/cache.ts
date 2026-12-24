import { redis } from "./redis";

/**
 * Self-hosted cache layer with runtime toggle between:
 * - "memory": Fast in-memory cache + direct local PostgreSQL (0 ms overhead, default)
 * - "redis":  Upstash Redis remote cache (falls back to memory if unavailable)
 */

export type CacheMode = "memory" | "redis";

const STALE_KEY_TTL = 7 * 24 * 3600; // 7 days

interface MemoryEntry {
  value: unknown;
  expiresAt: number;
}

const globalForCache = globalThis as unknown as {
  __sudarshanMemCache?: Map<string, MemoryEntry>;
  __sudarshanStaleCache?: Map<string, MemoryEntry>;
  __sudarshanCacheMode?: CacheMode;
};

const memCache = (globalForCache.__sudarshanMemCache ??= new Map<string, MemoryEntry>());
const staleCache = (globalForCache.__sudarshanStaleCache ??= new Map<string, MemoryEntry>());

if (!globalForCache.__sudarshanCacheMode) {
  globalForCache.__sudarshanCacheMode =
    process.env.USE_REMOTE_REDIS === "true" && !!redis ? "redis" : "memory";
}

export function getCacheMode(): CacheMode {
  return globalForCache.__sudarshanCacheMode || "memory";
}

export function setCacheMode(mode: CacheMode): void {
  globalForCache.__sudarshanCacheMode = mode === "redis" && !!redis ? "redis" : "memory";
}

export function clearMemoryCache(): void {
  memCache.clear();
}

function shouldUseRedis(): boolean {
  return getCacheMode() === "redis" && !!redis;
}

function staleKey(key: string): string {
  return `stale:${key}`;
}

export async function getCached<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlSeconds: number
): Promise<T> {
  const now = Date.now();
  const useRedis = shouldUseRedis();

  // 1. Check in-memory cache first when in "memory" mode
  if (!useRedis) {
    const mem = memCache.get(key);
    if (mem && mem.expiresAt > now) {
      return mem.value as T;
    }
  }

  // Or check remote Redis when in "redis" mode
  if (useRedis && redis) {
    try {
      const cached = await redis.get<T>(key);
      if (cached !== null && cached !== undefined) {
        memCache.set(key, { value: cached, expiresAt: now + ttlSeconds * 1000 });
        return cached;
      }
    } catch (redisErr) {
      console.warn(`[Cache] Redis read failed for "${key}", falling back to DB:`, redisErr);
    }
  }

  // 2. Fetch fresh from PostgreSQL
  try {
    const freshData = await fetcher();
    if (freshData !== null && freshData !== undefined) {
      memCache.set(key, { value: freshData, expiresAt: now + ttlSeconds * 1000 });
      staleCache.set(key, { value: freshData, expiresAt: now + STALE_KEY_TTL * 1000 });

      if (useRedis && redis) {
        void redis.set(key, freshData, { ex: ttlSeconds }).catch(() => {});
        void redis.set(staleKey(key), freshData, { ex: STALE_KEY_TTL }).catch(() => {});
      }
    }
    return freshData;
  } catch (fetchErr) {
    const stale = staleCache.get(key);
    if (stale && stale.expiresAt > now) {
      return stale.value as T;
    }
    throw fetchErr;
  }
}

export async function invalidateCache(...keys: string[]): Promise<void> {
  for (const key of keys) {
    memCache.delete(key);
  }
  if (shouldUseRedis() && redis) {
    try {
      for (const key of keys) {
        await redis.del(key);
      }
    } catch (err) {
      console.warn("[Cache] Cache invalidation failed:", err);
    }
  }
}

export async function warmCache<T>(key: string, data: T, ttlSeconds: number): Promise<void> {
  if (data === null || data === undefined) return;
  const now = Date.now();
  memCache.set(key, { value: data, expiresAt: now + ttlSeconds * 1000 });
  staleCache.set(key, { value: data, expiresAt: now + STALE_KEY_TTL * 1000 });
  if (shouldUseRedis() && redis) {
    try {
      await redis.set(key, data, { ex: ttlSeconds });
      await redis.set(staleKey(key), data, { ex: STALE_KEY_TTL });
    } catch (err) {
      console.warn(`[Cache] warmCache failed for "${key}":`, err);
    }
  }
}

export const CacheKeys = {
  channelsPublic: "channels:public:v6",
  channelMeta: (channelId: string) => `channel:meta:${channelId}`,
  userRole: (userId: string) => `user:${userId}:role`,
  userAssignments: (userId: string) => `user:${userId}:assignments`,
  bcdbVerified: (email: string) => `bcdb:${email.toLowerCase().trim()}`,
  watchLater: (userId: string) => `user:${userId}:watchlater`,
  favChannels: (userId: string) => `user:${userId}:favchannels`,
} as const;
