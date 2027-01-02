import { NextRequest, NextResponse } from "next/server";
import { createClient } from '@/lib/local-db-client';
import { supabaseYt } from "@/lib/supabase-yt";
import { redis } from "@/lib/redis";
import { getCached, warmCache, CacheKeys } from "@/lib/cache";
import { getUserFromToken } from "@/lib/auth-utils";


const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

const CACHE_SECONDS = 1800; // 30 minutes
const BG_REFRESH_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const lastBgRefresh = new Map<string, number>();

async function refreshChannelPage1InBackground(
  channelId: string,
  channelTitle: string,
  channelLogo: string,
  maxResults: number,
  cacheKey: string
) {
  const now = Date.now();
  const last = lastBgRefresh.get(channelId) || 0;
  if (now - last < BG_REFRESH_COOLDOWN_MS) return;
  lastBgRefresh.set(channelId, now);

  try {
    const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
    channelUrl.searchParams.set("id", channelId);
    channelUrl.searchParams.set("part", "snippet,contentDetails");

    const { data: cData } = await fetchFromYouTubeWithFallback(channelUrl);
    const channelItem = cData.items?.[0];
    const uploadsId = channelItem?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsId) return;

    let resolvedTitle = channelTitle;
    let resolvedLogo = channelLogo;
    if (channelItem?.snippet) {
      if (!resolvedTitle && channelItem.snippet.title) resolvedTitle = channelItem.snippet.title;
      if (!resolvedLogo && channelItem.snippet.thumbnails) {
        resolvedLogo =
          channelItem.snippet.thumbnails.high?.url ||
          channelItem.snippet.thumbnails.medium?.url ||
          channelItem.snippet.thumbnails.default?.url || "";
      }
    }

    const apiUrl = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    apiUrl.searchParams.set("playlistId", uploadsId);
    apiUrl.searchParams.set("part", "snippet,contentDetails");
    apiUrl.searchParams.set("maxResults", String(maxResults));

    const { data } = await fetchFromYouTubeWithFallback(apiUrl);
    const mappedItems = (data.items ?? [])
      .map((item: any) => {
        const snippet = item.snippet;
        if (!snippet) return null;
        const title = snippet.title ?? "";
        if (title === "Private video" || title === "Deleted video") return null;
        const id = item.id?.videoId ?? snippet.resourceId?.videoId ?? (typeof item.id === "string" ? item.id : item.id?.videoId);
        if (!id || id.length !== 11) return null;
        const isLiveNow = snippet.liveBroadcastContent === "live" || snippet.liveBroadcastContent === "completed" || snippet.liveBroadcastContent === "upcoming";
        return {
          id,
          title: title || "Untitled",
          thumbnail: snippet.thumbnails?.maxres?.url ??
            snippet.thumbnails?.high?.url ??
            snippet.thumbnails?.medium?.url ??
            `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
          date: snippet.publishedAt ? formatRelativeDate(snippet.publishedAt) : "",
          published: snippet.publishedAt ?? "",
          type: isLiveNow ? "live" : "video",
          playlistCount: item.contentDetails?.itemCount,
        };
      })
      .filter(Boolean);

    if (mappedItems.length > 0) {
      const dbRecords = mappedItems.map((item: any) => ({
        video_id: item.id,
        channel_id: channelId,
        title: item.title,
        description: "",
        thumbnail_url: item.thumbnail,
        published_at: item.published,
        kind: "video",
        updated_at: new Date().toISOString()
      }));

      const { error } = await supabaseYt.from("yt_videos")
        .upsert(dbRecords, { onConflict: "video_id", ignoreDuplicates: true });
      if (error) {
        console.error("[Real-Time Sync] Background refresh upsert failed:", error.message);
      }

      const nextToken = mappedItems.length === maxResults
        ? String(maxResults) + (data.nextPageToken ? ":" + data.nextPageToken : "")
        : "";
      await warmCache(cacheKey, {
        items: mappedItems,
        nextPageToken: nextToken,
        channelTitle: resolvedTitle,
        channelLogo: resolvedLogo,
      }, 600);
    }
  } catch (err: any) {
    console.warn("[Real-Time Sync] Background refresh skipped:", err?.message || err);
  }
}

/**
 * 0-API-Token Live Stream Detector:
 * Uses youtube-nocookie.com's public browse endpoint (which works even when
 * www.youtube.com is blocked on filtered networks) and parses both
 * lockupViewModel and videoRenderer nodes for active LIVE streams.
 */
async function fetchLiveStreamsFree(channelId: string): Promise<VideoItem[]> {
  try {
    const res = await fetch("https://www.youtube-nocookie.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20240401.00.00", hl: "en", gl: "US" } },
        browseId: channelId,
        params: "EgZzdHJlYW1z8gYECgJ6AA==",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return [];
    const data = await res.json();
    const liveItems: VideoItem[] = [];
    const seenIds = new Set<string>();

    const visit = (node: any) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }

      // 1. Modern YouTube lockupViewModel
      const lvm = node.lockupViewModel;
      if (lvm && typeof lvm.contentId === "string" && lvm.contentId.length === 11) {
        const overlays = lvm.contentImage?.thumbnailViewModel?.overlays;
        const isLiveLockup = Array.isArray(overlays) && overlays.some((ov: any) =>
          Array.isArray(ov?.thumbnailBottomOverlayViewModel?.badges) &&
          ov.thumbnailBottomOverlayViewModel.badges.some(
            (b: any) =>
              b?.thumbnailBadgeViewModel?.badgeStyle === "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE" ||
              String(b?.thumbnailBadgeViewModel?.text || "").toUpperCase() === "LIVE"
          )
        );

        if (isLiveLockup && !seenIds.has(lvm.contentId)) {
          seenIds.add(lvm.contentId);
          const title = lvm.metadata?.lockupMetadataViewModel?.title?.content || "Live Stream";
          const sources = lvm.contentImage?.thumbnailViewModel?.image?.sources;
          const thumbnail =
            (Array.isArray(sources) && sources.length > 0 ? sources[sources.length - 1]?.url : null) ||
            `https://i.ytimg.com/vi/${lvm.contentId}/hqdefault.jpg`;

          liveItems.push({
            id: lvm.contentId,
            title,
            thumbnail,
            date: "Live Now",
            published: new Date().toISOString(),
            type: "live",
          });
        }
      }

      // 2. Legacy videoRenderer / gridVideoRenderer
      const vr = node.videoRenderer || node.gridVideoRenderer;
      if (vr && typeof vr.videoId === "string" && vr.videoId.length === 11) {
        const hasLiveOverlay = Array.isArray(vr.thumbnailOverlays) && vr.thumbnailOverlays.some(
          (o: any) => o?.thumbnailOverlayTimeStatusRenderer?.style === "LIVE"
        );
        const hasLiveBadge = Array.isArray(vr.badges) && vr.badges.some(
          (b: any) =>
            b?.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_LIVE_NOW" ||
            String(b?.metadataBadgeRenderer?.label || "").toUpperCase() === "LIVE"
        );
        const viewText =
          vr.viewCountText?.runs?.map((r: any) => r.text).join("") ||
          vr.viewCountText?.simpleText ||
          "";
        const isWatchingNow = /watching/i.test(viewText);

        if ((hasLiveOverlay || hasLiveBadge || isWatchingNow) && !seenIds.has(vr.videoId)) {
          seenIds.add(vr.videoId);
          const title =
            vr.title?.runs?.map((r: any) => r.text).join("") ||
            vr.title?.simpleText ||
            "Live Stream";
          const thumbs = vr.thumbnail?.thumbnails;
          const thumbnail =
            (Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : null) ||
            `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;

          liveItems.push({
            id: vr.videoId,
            title,
            thumbnail,
            date: viewText ? viewText.trim() : "Live Now",
            published: new Date().toISOString(),
            type: "live",
          });
        }
      }

      for (const key of Object.keys(node)) {
        visit(node[key]);
      }
    };

    visit(data);
    return liveItems;
  } catch (err: any) {
    console.warn(`[Live Free Fetch] Failed for ${channelId}:`, err?.message || err);
    return [];
  }
}

/**
 * 0-API-Token Shorts Fetcher:
 * Fetches the channel's official Shorts tab via youtube-nocookie.com's browse API
 * so only genuine YouTube Shorts are returned (no long videos).
 */
async function fetchChannelShortsFree(channelId: string): Promise<VideoItem[]> {
  try {
    const res = await fetch("https://www.youtube-nocookie.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20240401.00.00", hl: "en", gl: "US" } },
        browseId: channelId,
        params: "EgZzaG9ydHPyBgUKA5oBAA==",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return [];
    const data = await res.json();
    const shortItems: VideoItem[] = [];
    const seenIds = new Set<string>();

    const visit = (node: any) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }

      const sl = node.shortsLockupViewModel;
      if (sl) {
        const videoId =
          sl.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId ||
          (typeof sl.entityId === "string" ? sl.entityId.replace("shorts-shelf-item-", "") : "");

        if (typeof videoId === "string" && videoId.length === 11 && !seenIds.has(videoId)) {
          seenIds.add(videoId);
          const rawA11y = typeof sl.accessibilityText === "string" ? sl.accessibilityText : "";
          const cleanA11yTitle = rawA11y.replace(/,\s*[\d,.]+[KMB]?\s*views?\s*-\s*play Short$/i, "").trim();
          const title =
            sl.overlayMetadata?.primaryText?.content ||
            cleanA11yTitle ||
            "YouTube Short";
          const viewsText = sl.overlayMetadata?.secondaryText?.content || "";
          const reelThumbs = sl.onTap?.innertubeCommand?.reelWatchEndpoint?.thumbnail?.thumbnails;
          const cardSources = sl.thumbnail?.sources;
          const thumbnail =
            (Array.isArray(reelThumbs) && reelThumbs.length > 0 ? reelThumbs[reelThumbs.length - 1]?.url : null) ||
            (Array.isArray(cardSources) && cardSources.length > 0 ? cardSources[cardSources.length - 1]?.url : null) ||
            `https://i.ytimg.com/vi/${videoId}/frame0.jpg`;

          shortItems.push({
            id: videoId,
            title,
            thumbnail,
            date: viewsText || "Short",
            published: "",
            type: "short",
          });
        }
      }

      for (const key of Object.keys(node)) {
        visit(node[key]);
      }
    };

    visit(data);
    return shortItems;
  } catch (err: any) {
    console.warn(`[Shorts Free Fetch] Failed for ${channelId}:`, err?.message || err);
    return [];
  }
}

/**
 * 0-API-Token Playlists Fetcher:
 * Fetches the channel's live Playlists tab via youtube-nocookie.com's browse API
 * without consuming any YouTube Data API quota.
 */
async function fetchChannelPlaylistsFree(
  channelId: string,
  continuationToken?: string
): Promise<{ items: any[]; nextContinuationToken: string }> {
  try {
    const payload = continuationToken
      ? {
          context: { client: { clientName: "WEB", clientVersion: "2.20240401.00.00", hl: "en", gl: "US" } },
          continuation: continuationToken,
        }
      : {
          context: { client: { clientName: "WEB", clientVersion: "2.20240401.00.00", hl: "en", gl: "US" } },
          browseId: channelId,
          params: "EglwbGF5bGlzdHPyBgoKCEIGCgIQaCIA",
        };

    const res = await fetch("https://www.youtube-nocookie.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return { items: [], nextContinuationToken: "" };
    const data = await res.json();
    const playlistItems: any[] = [];
    const seenIds = new Set<string>();
    let nextContinuationToken = "";

    const parseCount = (text?: string): number => {
      if (!text) return 0;
      const m = text.replace(/,/g, "").match(/\d+/);
      return m ? parseInt(m[0], 10) : 0;
    };

    const visit = (node: any) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }

      // Capture continuation token for Load More
      const contToken = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
      if (typeof contToken === "string" && contToken && !nextContinuationToken) {
        nextContinuationToken = contToken;
      }

      // 1. Modern YouTube lockupViewModel (playlist)
      const lvm = node.lockupViewModel;
      if (lvm && lvm.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" && typeof lvm.contentId === "string" && lvm.contentId && !seenIds.has(lvm.contentId)) {
        seenIds.add(lvm.contentId);
        const title = lvm.metadata?.lockupMetadataViewModel?.title?.content || "Untitled Playlist";
        const sources =
          lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources ||
          lvm.contentImage?.thumbnailViewModel?.image?.sources;
        const thumbnail =
          (Array.isArray(sources) && sources.length > 0 ? sources[sources.length - 1]?.url : null) || "";
        const badgeText =
          lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays?.[0]
            ?.thumbnailOverlayBadgeViewModel?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text || "";
        const metaRows = lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
        const metaTexts: string[] = Array.isArray(metaRows)
          ? metaRows.flatMap((r: any) => (r?.metadataParts || []).map((p: any) => p?.text?.content)).filter(Boolean)
          : [];
        const updatedText = metaTexts.find((t: string) => /updated|ago|today|yesterday/i.test(t)) || "";

        playlistItems.push({
          id: lvm.contentId,
          title,
          thumbnail,
          date: updatedText,
          published: "",
          type: "playlist",
          playlistCount: parseCount(badgeText),
        });
      }

      // 2. Legacy gridPlaylistRenderer / playlistRenderer
      const gpl = node.gridPlaylistRenderer || node.playlistRenderer;
      if (gpl && typeof gpl.playlistId === "string" && gpl.playlistId && !seenIds.has(gpl.playlistId)) {
        seenIds.add(gpl.playlistId);
        const title =
          gpl.title?.runs?.map((r: any) => r.text).join("") ||
          gpl.title?.simpleText ||
          "Untitled Playlist";
        const thumbs = gpl.thumbnail?.thumbnails || gpl.thumbnails?.[0]?.thumbnails;
        const thumbnail =
          (Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : null) || "";
        const countText =
          gpl.videoCountText?.runs?.map((r: any) => r.text).join("") ||
          gpl.videoCountShortText?.simpleText ||
          "";

        playlistItems.push({
          id: gpl.playlistId,
          title,
          thumbnail,
          date: "",
          published: "",
          type: "playlist",
          playlistCount: parseCount(countText),
        });
      }

      for (const key of Object.keys(node)) {
        visit(node[key]);
      }
    };

    visit(data);
    return { items: playlistItems, nextContinuationToken };
  } catch (err: any) {
    console.warn(`[Playlists Free Fetch] Failed for ${channelId}:`, err?.message || err);
    return { items: [], nextContinuationToken: "" };
  }
}

interface VideoItem {
  id: string;
  title: string;
  thumbnail: string;
  date: string;
  published: string;
  type: "video" | "live" | "short";
}

function formatRelativeDate(dateStr: string): string {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return "";

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();

  // Handle future dates (upcoming live streams / scheduled classes)
  if (diffMs < 0) {
    const absDiffMs = Math.abs(diffMs);
    const diffMinutes = Math.floor(absDiffMs / (1000 * 60));
    const diffHours = Math.floor(absDiffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(absDiffMs / (1000 * 60 * 60 * 24));

    if (diffMinutes < 60) return `Starts in ${diffMinutes} min`;
    if (diffHours < 24) return `Starts in ${diffHours} hour${diffHours !== 1 ? "s" : ""}`;
    if (diffDays < 7) {
      return `Scheduled: ${date.toLocaleDateString("en-IN", { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
    }
    return `Scheduled: ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;
  }

  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);

  if (diffMinutes < 60) return `${diffMinutes} min ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours !== 1 ? "s" : ""} ago`;
  if (diffDays < 7) return `${diffDays} day${diffDays !== 1 ? "s" : ""} ago`;
  if (diffWeeks < 4) return `${diffWeeks} week${diffWeeks !== 1 ? "s" : ""} ago`;
  if (diffMonths < 12) return `${diffMonths} month${diffMonths !== 1 ? "s" : ""} ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

// Production-grade YouTube API Fetcher with Multi-API-Key Failover Rotation
async function fetchFromYouTubeWithFallback(apiUrl: URL): Promise<{ response: Response; data: any }> {
  const keys = [
    process.env.YOUTUBE_API_KEY,
    process.env.YOUTUBE_API_KEY_FALLBACK
  ].filter(Boolean) as string[];

  if (keys.length === 0) {
    throw new Error("YouTube API Keys are missing in configuration");
  }

  let lastError = null;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const maskedKey = `${key.substring(0, 5)}...${key.substring(key.length - 4)}`;
    apiUrl.searchParams.set("key", key);

    try {
      const response = await fetch(apiUrl.toString(), { cache: "no-store" });
      const data = await response.json();

      if (response.ok) {
        if (i > 0) {
          console.log(`[YouTube API Key Rotation] Successfully fetched using fallback key: ${maskedKey}`);
        }
        return { response, data };
      }

      const isQuotaError = data.error?.errors?.some((e: any) => e.reason === "quotaExceeded") || 
                           data.error?.message?.includes("quota") || 
                           response.status === 403;

      if (isQuotaError) {
        console.warn(`[YouTube API Key Rotation] Quota exceeded for key: ${maskedKey}. Trying next key.`);
      } else {
        console.warn(`[YouTube API Key Rotation] API call failed for key: ${maskedKey} with status ${response.status}: ${data.error?.message}. Trying next key.`);
      }
      lastError = data;
    } catch (err: any) {
      console.error(`[YouTube API Key Rotation] Fetch exception for key: ${maskedKey}:`, err.message);
      lastError = err;
    }
  }

  throw new Error(lastError?.error?.message || lastError?.message || "All configured YouTube API keys are exhausted or failed");
}

export async function GET(request: NextRequest) {
  // The YouTube API must be accessible to anonymous users for public channels.
  // Private channel authorization is explicitly handled below during the channelMeta check.
  // const user = getUserFromToken(request);


  const { searchParams } = new URL(request.url);
  const videoId = searchParams.get("videoId");
  const channelId = searchParams.get("channelId")?.trim() || null;
  const playlistId = searchParams.get("playlistId"); // For entering a playlist
  const infoOnly = searchParams.get("infoOnly") === "true";
  const type = searchParams.get("type") ?? "videos";
  let pageToken = searchParams.get("pageToken") ?? "";
  if (pageToken === "undefined" || pageToken === "null") {
    pageToken = "";
  }
  let offset = 0;
  let googlePageToken = "";
  const maxResults = Math.min(parseInt(searchParams.get("maxResults") ?? "50"), 50);

  // Handle single video fetch if videoId is provided
  if (videoId) {
    const videoCacheKey = `yt:video:${videoId}`;
    if (redis) {
      try {
        const cached = await redis.get(videoCacheKey);
        if (cached) {
          return NextResponse.json(cached);
        }
      } catch (err) {
        console.error("Redis Cache Read Error (video details):", err);
      }
    }

    try {
      // 1. Try DB first
      const { data: videoRecord } = await supabaseYt
        .from("yt_videos")
        .select("*")
        .eq("video_id", videoId)
        .maybeSingle();

      if (videoRecord) {
        const videoData = {
          id: videoRecord.video_id,
          title: videoRecord.title,
          thumbnail: videoRecord.thumbnail_url || `https://i.ytimg.com/vi/${videoRecord.video_id}/mqdefault.jpg`,
          date: videoRecord.published_at ? formatRelativeDate(videoRecord.published_at) : "",
          published: videoRecord.published_at ?? "",
          type: videoRecord.kind || "video"
        };

        if (redis) {
          try {
            await redis.set(videoCacheKey, videoData, { ex: 86400 }); // Cache details for 24 hours
          } catch (cacheErr) {
            console.error("Redis Cache Write Error (video details):", cacheErr);
          }
        }

        return NextResponse.json(videoData);
      }

      // 2. Try YouTube API with Fallback rotation
      const apiUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
      apiUrl.searchParams.set("id", videoId);
      apiUrl.searchParams.set("part", "snippet,contentDetails");

      const { data } = await fetchFromYouTubeWithFallback(apiUrl);
      const item = data.items?.[0];

      if (!item) {
        return NextResponse.json({ error: "Video not found" }, { status: 404 });
      }

      const snippet = item.snippet;
      const videoData = {
        id: item.id,
        title: snippet.title,
        thumbnail: snippet.thumbnails?.maxres?.url ?? 
                   snippet.thumbnails?.high?.url ?? 
                   snippet.thumbnails?.medium?.url ?? 
                   `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`,
        date: snippet.publishedAt ? formatRelativeDate(snippet.publishedAt) : "",
        published: snippet.publishedAt ?? "",
        type: "video"
      };

      if (redis) {
        try {
          await redis.set(videoCacheKey, videoData, { ex: 86400 }); // Cache details for 24 hours
        } catch (cacheErr) {
          console.error("Redis Cache Write Error (video details):", cacheErr);
        }
      }

      return NextResponse.json(videoData);
    } catch (err) {
      console.error("Single video fetch error:", err);
      return NextResponse.json({ error: "Failed to fetch video details" }, { status: 500 });
    }
  }


  if (!channelId && !playlistId) {
    return NextResponse.json({ error: "Missing identity parameter" }, { status: 400 });
  }

  // Fast metadata-only lookup for Admin "Fetch" button (works for brand-new channels not yet in DB)
  if (infoOnly && channelId) {
    try {
      const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
      channelUrl.searchParams.set("id", channelId);
      channelUrl.searchParams.set("part", "snippet");

      const { data: cData } = await fetchFromYouTubeWithFallback(channelUrl);
      const channelItem = cData.items?.[0];

      if (!channelItem) {
        return NextResponse.json({ error: "YouTube channel not found for this Channel ID" }, { status: 404 });
      }

      const title = channelItem.snippet?.title || "";
      const logo =
        channelItem.snippet?.thumbnails?.high?.url ||
        channelItem.snippet?.thumbnails?.medium?.url ||
        channelItem.snippet?.thumbnails?.default?.url ||
        "";

      return NextResponse.json({
        items: [],
        nextPageToken: "",
        channelTitle: title,
        channelLogo: logo,
      });
    } catch (err: any) {
      console.error("[YouTube infoOnly] Failed to fetch channel metadata:", err);
      return NextResponse.json(
        { error: err?.message || "Failed to fetch channel info from YouTube" },
        { status: 500 }
      );
    }
  }

  let channelTitle = "";
  let channelLogo = "";
  let isPrivateChannel = false;

  try {
    // Step 1: If we have a channelId, get basic info and check privacy
    if (channelId) {
      // PRIVACY CHECK: Cached (2hr TTL) — channel visibility rarely changes
      const channelMeta = await getCached(
        CacheKeys.channelMeta(channelId),
        async () => {
          const { data } = await supabase
            .from("youtube_channels")
            .select("id, name, custom_logo, visibility")
            .eq("channel_id", channelId)
            .single();
          return data;
        },
        7200 // 2 hours
      );

      if (channelMeta) {
        channelTitle = channelMeta.name || "";
        channelLogo = channelMeta.custom_logo || "";
        isPrivateChannel = channelMeta.visibility === "private";

        if (channelMeta.visibility === 'private') {
          let hasAccess = false;
          
          // Local JWT decode — no network call needed
          const authUser = getUserFromToken(request);
          if (authUser) {
            const roleData = await getCached(
              CacheKeys.userRole(authUser.id),
              async () => {
                const { data: profile } = await supabase
                  .from("profiles")
                  .select("role, roles")
                  .eq("id", authUser.id)
                  .single();
                const roles = Array.isArray(profile?.roles) ? profile.roles : [profile?.role].filter(r => r !== null && r !== undefined);
                return { roles: roles.map(Number) };
              },
              604800 // 7 days cache
            );
            
            const isSuperAdmin = roleData.roles.includes(1);
            
            if (isSuperAdmin) {
              hasAccess = true;
            } else {
              const { data: assignment } = await supabase
                .from("youtube_channel_assignments")
                .select("id")
                .eq("channel_id", channelMeta.id)
                .eq("user_id", authUser.id)
                .single();
              if (assignment) hasAccess = true;
            }
          }
          
          if (!hasAccess) {
            return NextResponse.json({ error: "Private Channel: Access Restricted" }, { status: 403 });
          }
        }
      }
    }

    const cacheKey = `yt:list:${channelId ?? ""}:${playlistId ?? ""}:${type}:${pageToken}:${maxResults}`;
    // Live streams must always be real-time — never cache the live tab
    const isLiveTab = type === "live" && !playlistId;
    const responseCacheControl = isLiveTab
      ? "no-store"
      : isPrivateChannel
        ? "private, max-age=60"
        : `public, max-age=60, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=300`;

    // Live tab: 0-API-token check against YouTube's public /streams page (cached 60s)
    if (isLiveTab && channelId) {
      const liveItems = await getCached(
        `yt:live:free:${channelId}`,
        () => fetchLiveStreamsFree(channelId),
        60
      );
      return NextResponse.json(
        {
          items: liveItems,
          nextPageToken: "",
          channelTitle,
          channelLogo,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Shorts tab (Page 1): 0-API-token official YouTube Shorts tab via youtube-nocookie.com (cached 10 min)
    if (type === "shorts" && !playlistId && channelId && (!pageToken || pageToken === "undefined" || pageToken === "null")) {
      const freeShorts = await getCached(
        `yt:shorts:free:${channelId}`,
        () => fetchChannelShortsFree(channelId),
        600
      );
      if (freeShorts.length > 0) {
        // Persist verified real Shorts to DB in background so fallback always has clean Shorts
        const shortRecords = freeShorts.map((item) => ({
          video_id: item.id,
          channel_id: channelId,
          title: item.title,
          thumbnail_url: item.thumbnail,
          kind: "short",
          is_short: true,
          updated_at: new Date().toISOString(),
        }));
        void (async () => {
          try {
            const { error } = await supabaseYt
              .from("yt_videos")
              .upsert(shortRecords, { onConflict: "video_id" });
            if (error) console.warn("[Shorts DB Sync] Upsert warning:", error.message);
          } catch (err: any) {
            console.warn("[Shorts DB Sync] Error:", err?.message || err);
          }
        })();

        return NextResponse.json(
          {
            items: freeShorts,
            nextPageToken: "",
            channelTitle,
            channelLogo,
          },
          { headers: { "Cache-Control": responseCacheControl } }
        );
      }
    }

    // Playlists tab (Page 1 & continuation pages): 0-API-token live YouTube Playlists tab via youtube-nocookie.com (cached 10 min) + DB upsert
    const isPlaylistsFirstPage = !pageToken || pageToken === "undefined" || pageToken === "null";
    const isPlaylistsContPage = pageToken.startsWith("ytc:");
    if (type === "playlists" && !playlistId && channelId && (isPlaylistsFirstPage || isPlaylistsContPage)) {
      const contToken = isPlaylistsContPage ? pageToken.slice(4) : undefined;
      const { items: freePlaylists, nextContinuationToken } = await getCached(
        `yt:playlists:free:${channelId}:${contToken || "p1"}`,
        () => fetchChannelPlaylistsFree(channelId, contToken),
        600
      );
      if (freePlaylists.length > 0) {
        // Enrich dates from yt_playlists (created_at / updated_at) where available
        try {
          const { data: existingPls } = await supabaseYt
            .from("yt_playlists")
            .select("playlist_id, created_at, updated_at")
            .eq("channel_id", channelId);
          const dateMap = new Map<string, string>();
          for (const row of existingPls || []) {
            const ts = row.updated_at || row.created_at;
            if (ts) dateMap.set(row.playlist_id, ts);
          }
          const nowIso = new Date().toISOString();
          for (const pl of freePlaylists) {
            if (!pl.date) {
              const ts = dateMap.get(pl.id) || nowIso;
              pl.published = ts;
              pl.date = formatRelativeDate(ts);
            }
          }
        } catch {
          const nowDate = formatRelativeDate(new Date().toISOString());
          for (const pl of freePlaylists) {
            if (!pl.date) pl.date = nowDate;
          }
        }

        const playlistRecords = freePlaylists.map((pl: any) => ({
          playlist_id: pl.id,
          channel_id: channelId,
          title: pl.title,
          thumbnail_url: pl.thumbnail,
          video_count: pl.playlistCount || 0,
          updated_at: new Date().toISOString(),
        }));
        void (async () => {
          try {
            const { error } = await supabaseYt
              .from("yt_playlists")
              .upsert(playlistRecords, { onConflict: "playlist_id" });
            if (error) console.warn("[Playlists DB Sync] Upsert warning:", error.message);
          } catch (err: any) {
            console.warn("[Playlists DB Sync] Error:", err?.message || err);
          }
        })();

        return NextResponse.json(
          {
            items: freePlaylists,
            nextPageToken: nextContinuationToken ? `ytc:${nextContinuationToken}` : "",
            channelTitle,
            channelLogo,
          },
          { headers: { "Cache-Control": responseCacheControl } }
        );
      }
    }

async function prependLiveStreams(channelId: string, items: any[]): Promise<any[]> {
  try {
    const liveItems = await getCached(
      `yt:live:free:${channelId}`,
      () => fetchLiveStreamsFree(channelId),
      60
    );
    const liveIds = new Set(liveItems.map((l) => l.id));
    const apiLive = items.filter((it) => it.type === "live" && !liveIds.has(it.id));
    const allLive = [...liveItems, ...apiLive];
    if (allLive.length === 0) return items;
    const allLiveIds = new Set(allLive.map((l) => l.id));
    return [...allLive, ...items.filter((it) => !allLiveIds.has(it.id))];
  } catch {
    return items;
  }
}

    // Check unified memory/Redis cache first (0ms in memory mode)
    const isPage1 = !pageToken || pageToken === "" || pageToken === "undefined" || pageToken === "null";
    if (!isLiveTab) {
      const memOrRedisCached = await getCached<any>(
        cacheKey,
        async () => null,
        CACHE_SECONDS
      );
      if (memOrRedisCached) {
        if (type === "videos" && !playlistId && channelId && isPage1 && Array.isArray(memOrRedisCached.items)) {
          const mergedItems = await prependLiveStreams(channelId, memOrRedisCached.items);
          return NextResponse.json(
            { ...memOrRedisCached, items: mergedItems },
            { headers: { "Cache-Control": responseCacheControl } }
          );
        }
        return NextResponse.json(memOrRedisCached, {
          headers: { "Cache-Control": responseCacheControl }
        });
      }
    }

    // Parse combined pageToken (format: "offset:googleToken" or just "offset" or just "googleToken")

    if (pageToken) {
      if (pageToken.includes(":")) {
        const parts = pageToken.split(":");
        offset = parseInt(parts[0]) || 0;
        googlePageToken = parts[1] || "";
      } else if (/^\d+$/.test(pageToken)) {
        offset = parseInt(pageToken) || 0;
      } else {
        googlePageToken = pageToken;
      }
    }

    // Step 2: Determine if we should query the database directly
    let useDatabase = false;
    let dbItems: any[] = [];
    let nextOffsetToken = "";

    if (!playlistId && channelId) {
      // - Playlists, Shorts, and Load More pages (!isPage1) are served from PostgreSQL / 0-token browse.
      // - Videos Page 1 uses 1 YouTube API token (cached 30m) + background DB upsert, with DB fallback on error.
      if (type === "playlists" || type === "shorts" || !isPage1) {
        if (type === "live") {
          return NextResponse.json({
            items: [],
            nextPageToken: "",
            channelTitle,
            channelLogo
          });
        } else if (type === "playlists") {
          const { data: playlists } = await supabaseYt
            .from("yt_playlists")
            .select("playlist_id, title, thumbnail_url, created_at, video_count")
            .eq("channel_id", channelId)
            .order("created_at", { ascending: false })
            .range(offset, offset + maxResults - 1);
          
          if (playlists && playlists.length > 0) {
            useDatabase = true;
            dbItems = playlists.map(pl => ({
              id: pl.playlist_id,
              title: pl.title || "Untitled",
              thumbnail: pl.thumbnail_url || "",
              date: pl.created_at ? formatRelativeDate(pl.created_at) : "",
              published: pl.created_at || "",
              type: "playlist",
              playlistCount: pl.video_count || 0
            }));
            if (playlists.length === maxResults) {
              nextOffsetToken = String(offset + maxResults);
            }
          }
        } else {
          // Videos / Shorts (Page 1 & subsequent pages)
          let dbQuery = supabaseYt
            .from("yt_videos")
            .select("video_id, title, thumbnail_url, published_at, kind, is_short")
            .eq("channel_id", channelId)
            .neq("title", "Private video")
            .neq("title", "Deleted video")
            .order("published_at", { ascending: false });

          if (type === "live") {
            dbQuery = dbQuery.eq("kind", "live");
          } else if (type === "shorts") {
            dbQuery = dbQuery.or("kind.eq.short,and(is_short.eq.true,duration_seconds.lte.60)");
          }

          const { data: dbVideos } = await dbQuery.range(offset, offset + maxResults - 1);
          
          if (dbVideos && dbVideos.length > 0) {
            useDatabase = true;
            dbItems = dbVideos.map(vid => ({
              id: vid.video_id,
              title: vid.title || "Untitled",
              thumbnail: vid.thumbnail_url || `https://i.ytimg.com/vi/${vid.video_id}/mqdefault.jpg`,
              date: vid.published_at ? formatRelativeDate(vid.published_at) : "",
              published: vid.published_at || "",
              type: vid.is_short ? "short" : (vid.kind || "video"),
              playlistCount: undefined
            }));
            if (dbVideos.length === maxResults) {
              nextOffsetToken = String(offset + maxResults) + (googlePageToken ? ":" + googlePageToken : "");
            }
          } else if (type === "shorts") {
            // If channel has no shorts in DB, return empty immediately (0 API tokens)
            return NextResponse.json({
              items: [],
              nextPageToken: "",
              channelTitle,
              channelLogo,
            }, { headers: { "Cache-Control": responseCacheControl } });
          }
        }
      }
    }

    if (useDatabase) {
      const dbResult = {
        items: dbItems,
        nextPageToken: nextOffsetToken,
        channelTitle,
        channelLogo,
      };
      if (!isLiveTab) {
        void warmCache(cacheKey, dbResult, CACHE_SECONDS);
      }
      return NextResponse.json(
        dbResult,
        { headers: { "Cache-Control": responseCacheControl } }
      );
    }

    // Step 3: Google YouTube API Fetch with key rotation (used for Page 1 of Videos/Live, or specific playlists)
    let apiUrl: URL;

    if (playlistId) {
      apiUrl = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
      apiUrl.searchParams.set("playlistId", playlistId);
      apiUrl.searchParams.set("part", "snippet,contentDetails");
    } else if (type === "playlists") {
      apiUrl = new URL("https://www.googleapis.com/youtube/v3/playlists");
      apiUrl.searchParams.set("channelId", channelId!);
      apiUrl.searchParams.set("part", "snippet,contentDetails");
    } else {
      // 1-Token Optimization: YouTube channel uploads playlist is deterministically "UU" + channelId.slice(2)
      let uploadsId = channelId?.startsWith("UC") ? `UU${channelId.slice(2)}` : "";

      if (!uploadsId) {
        const channelUrl = new URL("https://www.googleapis.com/youtube/v3/channels");
        channelUrl.searchParams.set("id", channelId!);
        channelUrl.searchParams.set("part", "snippet,contentDetails");

        const { data: cData } = await fetchFromYouTubeWithFallback(channelUrl);
        const channelItem = cData.items?.[0];

        if (channelItem) {
          if (!channelTitle && channelItem.snippet?.title) {
            channelTitle = channelItem.snippet.title;
          }
          if (!channelLogo && channelItem.snippet?.thumbnails) {
            channelLogo = channelItem.snippet.thumbnails.high?.url ||
                          channelItem.snippet.thumbnails.medium?.url ||
                          channelItem.snippet.thumbnails.default?.url || "";
          }
        }
        uploadsId = channelItem?.contentDetails?.relatedPlaylists?.uploads || "";
      }

      if (!uploadsId) {
        return NextResponse.json({ error: "Uploads playlist not found for channel" }, { status: 404 });
      }

      apiUrl = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
      apiUrl.searchParams.set("playlistId", uploadsId);
      apiUrl.searchParams.set("part", "snippet,contentDetails");
    }

    apiUrl.searchParams.set("maxResults", String(maxResults));
    if (googlePageToken) apiUrl.searchParams.set("pageToken", googlePageToken);

    // Fetch using rotation
    const { data } = await fetchFromYouTubeWithFallback(apiUrl);

    const mappedItems = (data.items ?? [])
      .map((item: any) => {
        const snippet = item.snippet;
        if (!snippet) return null;

        const title = snippet.title ?? "";
        if (title === "Private video" || title === "Deleted video") return null;

        const isPlaylistItems = !!playlistId;
        const isPlaylistTab = type === "playlists" && !isPlaylistItems;

        let id = "";
        if (isPlaylistTab) {
          id = item.id;
        } else if (isPlaylistItems) {
          id = item.contentDetails?.videoId ?? snippet.resourceId?.videoId ?? (typeof item.id === 'string' ? item.id : item.id?.videoId);
        } else {
          id = item.id?.videoId ?? snippet.resourceId?.videoId ?? (typeof item.id === 'string' ? item.id : item.id?.videoId);
        }

        if (!id) return null;

        // Safeguard: YouTube video IDs are always exactly 11 characters.
        // If it's not 11 characters, it's a playlistItem ID or malformed (won't play), so we filter it out.
        if (!isPlaylistTab && id.length !== 11) return null;

        const isLiveNow = snippet.liveBroadcastContent === "live" || snippet.liveBroadcastContent === "upcoming";
        if (type === "live" && snippet.liveBroadcastContent !== "live") return null;

        return {
          id,
          title: title || "Untitled",
          thumbnail: snippet.thumbnails?.maxres?.url ??
            snippet.thumbnails?.high?.url ??
            snippet.thumbnails?.medium?.url ??
            `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
          date: snippet.publishedAt ? formatRelativeDate(snippet.publishedAt) : "",
          published: snippet.publishedAt ?? "",
          type: isPlaylistTab ? "playlist" : (isLiveNow ? "live" : "video"),
          playlistCount: item.contentDetails?.itemCount,
        };
      })
      .filter(Boolean);

    // REAL-TIME AUTO-CACHE:
    // In the background, upsert fetched videos (including videos inside an opened playlist) into yt_videos to keep DB fresh
    if (mappedItems.length > 0 && channelId && (playlistId || type !== "playlists")) {
      const dbRecords = mappedItems.map((item: any) => ({
        video_id: item.id,
        channel_id: channelId,
        title: item.title,
        description: "",
        thumbnail_url: item.thumbnail,
        published_at: item.published,
        kind: item.type === "live" ? "live" : "video",
        updated_at: new Date().toISOString()
      }));

      // REAL-TIME AUTO-CACHE:
      // In the background, upsert these page 1 videos into the database to keep it fresh
      (async () => {
        try {
          const { error } = await supabaseYt.from("yt_videos")
            .upsert(dbRecords, { onConflict: "video_id", ignoreDuplicates: true });
          if (error) console.error("[Real-Time Sync] Background auto-cache failed:", error.message);
          else console.log("[Real-Time Sync] Background auto-cache succeeded for channel", channelId);
        } catch (err: any) {
          console.error("[Real-Time Sync] Background auto-cache uncaught error:", err?.message || err);
        }
      })();
    }

    let responseNextToken = "";
    if (!playlistId) {
      if (mappedItems.length === maxResults) {
        const nextOffset = offset + maxResults;
        responseNextToken = String(nextOffset) + (data.nextPageToken ? ":" + data.nextPageToken : "");
      }
    } else {
      responseNextToken = data.nextPageToken ?? "";
    }

    const finalItems =
      type === "videos" && !playlistId && channelId && isPage1
        ? await prependLiveStreams(channelId, mappedItems)
        : mappedItems;

    const listResult = {
      items: finalItems,
      nextPageToken: responseNextToken,
      channelTitle,
      channelLogo,
    };

    // Don't cache live tab — must always be real-time from YouTube API
    if (!isLiveTab) {
      void warmCache(cacheKey, listResult, CACHE_SECONDS);
    }

    return NextResponse.json(
      listResult,
      { headers: { "Cache-Control": responseCacheControl } }
    );
  } catch (error: any) {
    console.error("API error:", error);
    // Ultimate fallback: Try to serve whatever we can from database
    try {
      if (channelId) {
        let fallbackItems: any[] = [];
        let nextOffsetToken = "";

        if (type === "live") {
          return NextResponse.json({
            items: [],
            nextPageToken: "",
            channelTitle,
            channelLogo
          });
        } else if (type === "playlists") {
          const { data: playlists } = await supabaseYt
            .from("yt_playlists")
            .select("*")
            .eq("channel_id", channelId)
            .order("created_at", { ascending: false })
            .range(offset, offset + maxResults - 1);
          if (playlists) {
            fallbackItems = playlists.map(pl => ({
              id: pl.playlist_id,
              title: pl.title || "Untitled",
              thumbnail: pl.thumbnail_url || "",
              date: pl.created_at ? formatRelativeDate(pl.created_at) : "",
              published: pl.created_at || "",
              type: "playlist",
              playlistCount: pl.video_count || 0
            }));
            if (playlists.length === maxResults) {
              nextOffsetToken = String(offset + maxResults);
            }
          }
        } else {
          const { data: dbVideos } = await supabaseYt
            .from("yt_videos")
            .select("*")
            .eq("channel_id", channelId)
            .order("published_at", { ascending: false })
            .range(offset, offset + maxResults - 1);
          if (dbVideos) {
            fallbackItems = dbVideos.map(vid => ({
              id: vid.video_id,
              title: vid.title || "Untitled",
              thumbnail: vid.thumbnail_url || `https://i.ytimg.com/vi/${vid.video_id}/mqdefault.jpg`,
              date: vid.published_at ? formatRelativeDate(vid.published_at) : "",
              published: vid.published_at || "",
              type: vid.kind || "video",
              playlistCount: undefined
            }));
            if (dbVideos.length === maxResults) {
              nextOffsetToken = String(offset + maxResults) + (googlePageToken ? ":" + googlePageToken : "");
            }
          }
        }

        return NextResponse.json({
          items: fallbackItems,
          nextPageToken: nextOffsetToken,
          channelTitle,
          channelLogo
        });
      }
    } catch (dbErr) {
      console.error("Double failure in fallback:", dbErr);
    }
    
    return NextResponse.json({ error: error?.message || "Internal error" }, { status: 500 });
  }
}
