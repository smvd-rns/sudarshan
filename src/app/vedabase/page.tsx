"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  RefreshCw,
  ExternalLink,
  Maximize2,
  Minimize2,
  Loader2,
  Home,
} from "lucide-react";

const VEDABASE_BASE = "https://vedabase.io/en";
const DEFAULT_URL = `${VEDABASE_BASE}/library/`;

function sanitizePath(rawPath: string | null): string {
  if (!rawPath) return "";
  return rawPath.replace(/^\/+/, "").replace(/[^a-zA-Z0-9/_-]/g, "");
}

function VedabaseContent() {
  const searchParams = useSearchParams();

  const initialQuery = searchParams.get("q") || "";
  const initialPath = sanitizePath(searchParams.get("path"));

  const getInitialUrl = () => {
    if (initialQuery.trim()) {
      return `${VEDABASE_BASE}/search/?query=${encodeURIComponent(initialQuery.trim())}`;
    }
    if (initialPath) {
      const normalized = initialPath.startsWith("library/")
        ? initialPath
        : `library/${initialPath}`;
      return `${VEDABASE_BASE}/${normalized.endsWith("/") ? normalized : `${normalized}/`}`;
    }
    return DEFAULT_URL;
  };

  const [iframeUrl, setIframeUrl] = useState<string>(getInitialUrl);
  const [iframeKey, setIframeKey] = useState(0);
  const [iframeLoading, setIframeLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Auto-hide loader quickly so slow third-party subresources never block reading
  useEffect(() => {
    if (!iframeLoading) return;
    const timer = setTimeout(() => setIframeLoading(false), 3000);
    return () => clearTimeout(timer);
  }, [iframeLoading, iframeKey]);

  // Sync if URL query params change via navigation
  useEffect(() => {
    const q = searchParams.get("q") || "";
    const p = sanitizePath(searchParams.get("path"));
    if (q.trim()) {
      const next = `${VEDABASE_BASE}/search/?query=${encodeURIComponent(q.trim())}`;
      if (next !== iframeUrl) {
        setIframeLoading(true);
        setIframeUrl(next);
        setIframeKey((k) => k + 1);
      }
    } else if (p) {
      const normalized = p.startsWith("library/") ? p : `library/${p}`;
      const next = `${VEDABASE_BASE}/${normalized.endsWith("/") ? normalized : `${normalized}/`}`;
      if (next !== iframeUrl) {
        setIframeLoading(true);
        setIframeUrl(next);
        setIframeKey((k) => k + 1);
      }
    }
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lock body scroll while on /vedabase so there are no double scrollbars
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const handleGoHome = () => {
    setIframeLoading(true);
    setIframeUrl(DEFAULT_URL);
    setIframeKey((k) => k + 1);
  };

  const handleReload = () => {
    setIframeLoading(true);
    setIframeKey((k) => k + 1);
  };

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-[1200] bg-[#fffdfa]"
          : "fixed inset-x-0 top-16 bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] md:top-14 md:bottom-0 z-40 bg-[#fffdfa]"
      }
    >
      {iframeLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-devo-50/85 z-10 pointer-events-none transition-opacity duration-300">
          <div className="flex flex-col items-center gap-3 text-devo-700 text-xs font-bold uppercase tracking-wider">
            <Loader2 className="w-8 h-8 animate-spin text-devo-600" />
            Loading Vedabase Library...
          </div>
        </div>
      )}

      <iframe
        key={iframeKey}
        src={iframeUrl}
        title="Vedabase Library"
        width="100%"
        height="100%"
        className="w-full h-full border-0 block"
        style={{
          width: "100%",
          minWidth: "100%",
          height: "100%",
          border: 0,
          display: "block",
        }}
        onLoad={() => setIframeLoading(false)}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="fullscreen; clipboard-write"
      />

      {/* Subtle Floating Controls */}
      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-1 bg-white/90 hover:bg-white shadow-lg border border-devo-200/80 rounded-full px-1.5 py-1 transition-all opacity-80 hover:opacity-100">
        <button
          onClick={handleGoHome}
          className="p-1.5 rounded-full text-devo-800 hover:bg-devo-100/70 active:scale-95 transition-all"
          title="Library Home"
          aria-label="Library Home"
        >
          <Home className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleReload}
          className="p-1.5 rounded-full text-devo-800 hover:bg-devo-100/70 active:scale-95 transition-all"
          title="Reload"
          aria-label="Reload"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setIsFullscreen((f) => !f)}
          className="p-1.5 rounded-full text-devo-800 hover:bg-devo-100/70 active:scale-95 transition-all"
          title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
          aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
        <a
          href={iframeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="p-1.5 rounded-full text-devo-800 hover:bg-devo-100/70 active:scale-95 transition-all"
          title="Open in new tab"
          aria-label="Open in new tab"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </div>
  );
}

export default function VedabasePage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-x-0 top-16 md:top-14 bottom-0 flex items-center justify-center bg-devo-50">
          <div className="flex flex-col items-center gap-3 text-devo-700 text-xs font-bold uppercase tracking-wider">
            <Loader2 className="w-8 h-8 animate-spin text-devo-600" />
            Initialising Library...
          </div>
        </div>
      }
    >
      <VedabaseContent />
    </Suspense>
  );
}
