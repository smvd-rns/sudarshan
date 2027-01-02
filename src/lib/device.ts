"use client";

/**
 * Returns true when running inside an Android APK, Capacitor wrapper, or Android WebView
 * (including older APKs that do not inject window.AndroidAuth).
 */
export const isApkOrWebView = (): boolean => {
  if (typeof window === "undefined") return false;

  const w = window as any;
  if (w.AndroidAuth || w.Capacitor?.isNativePlatform?.() || w.Capacitor) return true;

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  return /;\s*wv\)/i.test(ua) || /\bVersion\/\d+\.\d+.*Chrome\//i.test(ua);
};

/**
 * Returns true only for desktop/laptop browsers.
 * Excludes Capacitor APKs, Android WebViews (including older APKs with wide viewports),
 * and mobile/tablet user agents so website-only updates fix APKs without reinstalling.
 */
export const isDesktopLaptopView = (): boolean => {
  if (typeof window === "undefined") return false;
  if (isApkOrWebView()) return false;

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isMobileOrTablet = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle/i.test(ua);
  if (isMobileOrTablet) return false;

  return window.innerWidth >= 1024;
};

/**
 * Utility to open links in the system browser or the native YouTube app.
 * This is crucial for Capacitor apps to "break out" of the internal WebView (the APK browser)
 * to prevent users from having full unrestricted browser access within the app.
 */
export const openExternal = (url: string) => {
  if (typeof window === "undefined") return;

  const isLaptopView = isDesktopLaptopView();
  const isDriveLink = url.includes("drive.google.com");
  
  if (isLaptopView && !isDriveLink) {
    console.warn("[BLOCKED] External link blocked in laptop view:", url);
    window.dispatchEvent(new CustomEvent("show-policy", {
      detail: {
        titleMain: "External Link",
        titleHighlight: "Blocked",
        desc: "Restricted Navigation",
        content: "External links and new browser tabs are not allowed on laptop view.",
        sub: "Please continue your journey within this curated library."
      }
    }));
    return;
  }

  // 1. Check for Ashram Policy (YouTube restriction)
  const isYouTube = url.includes("youtube.com") || url.includes("youtu.be");
  if (isYouTube) {
    console.warn("[POLICY] YouTube link blocked by Temple Media Policy:", url);
    window.dispatchEvent(new CustomEvent("show-policy"));
    return;
  }

  // 1. Check for Capacitor global object (injected by Capacitor)
  const isCapacitor = (window as any).Capacitor;

  if (isCapacitor) {
    // In Capacitor, window.open with '_system' or '_blank' (if set up) 
    // is traditionally used to trigger the app-opener/native browser.
    // This will force the YouTube app to open on Android if available.
    window.open(url, "_system");
  } else {
    // Standard web browser behavior
    window.open(url, "_blank", "noopener,noreferrer");
  }
};
