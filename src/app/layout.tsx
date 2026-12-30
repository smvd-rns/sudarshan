import type { Metadata } from "next";
import Link from "next/link";
import { Inter, Outfit } from "next/font/google";
import "./globals.css";
import AuthGuard from "@/components/AuthGuard";
import PolicyModal from "@/components/PolicyModal";
import ServiceWorkerRegister from "@/components/ServiceWorkerRegister";
import { MediaProvider } from "@/context/MediaContext";
import IdktPlayer from "@/components/idkt/IdktPlayer";
import Navbar from "@/components/Navbar";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const outfit = Outfit({ subsets: ["latin"], variable: "--font-outfit" });

export const metadata: Metadata = {
  title: "Spiritual Echoes - Devotional Discourses",
  description: "A sanctuary of spiritual knowledge, housing enlightening discourses and lectures.",
  manifest: "/manifest.json",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${inter.variable} ${outfit.variable} font-sans antialiased`}
      >
        <ServiceWorkerRegister />
        <div className="min-h-screen flex flex-col">
          <AuthGuard>
            <MediaProvider>
              <Navbar />
              <main className="w-full pb-24 md:pb-8 flex-grow">
                {children}
              </main>
              <IdktPlayer />
            </MediaProvider>
          </AuthGuard>
          
          {/* Global Policy Modal */}
          <PolicyModal />
          {/* Simplified elegant footer */}
          <footer className="w-full bg-slate-900/5 py-6 mt-12 border-t border-devo-200 text-center">
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-4 text-sm font-medium text-devo-800">
              <p>
                © {new Date().getFullYear()} Devotional Discourses Hub. All rights reserved.
              </p>
              <span className="hidden sm:inline text-devo-300">|</span>
              <Link
                href="/privacy"
                className="underline underline-offset-2 hover:text-devo-600 transition-colors"
              >
                Privacy Policy
              </Link>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
