"use client";

import { Suspense } from "react";
import YouTubeChannelHub from "@/components/YouTubeChannelHub";
import MantraLoader from "@/components/MantraLoader";

export default function PortalPage() {
  // Home page is publicly accessible; YouTubeChannelHub & /api/youtube/channels
  // automatically restrict to public channels for guests and include private
  // assigned channels for authenticated users.
  return (
    <div className="bg-white py-6 sm:py-12">
      <Suspense fallback={<MantraLoader />}>
        <YouTubeChannelHub />
      </Suspense>
    </div>
  );
}
