"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Loader2, AlertCircle, Globe, Mail, Lock, Eye, EyeOff } from "lucide-react";

interface AuthUIProps {
  redirectTo?: string;
}

declare global {
  interface Window {
    AndroidAuth?: {
      isNativeGoogleSignInAvailable?: () => boolean;
      signInWithGoogle?: () => void;
    };
    __onNativeGoogleSignInSuccess?: (idToken: string) => void;
    __onNativeGoogleSignInError?: (message: string) => void;
  }
}

export default function AuthUI({ redirectTo = "/admin" }: AuthUIProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err) setAuthError(err);

    window.__onNativeGoogleSignInSuccess = async (idToken: string) => {
      try {
        const res = await fetch("/api/auth/google/native", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setAuthError(data?.error || "Google sign-in failed");
          setIsLoading(false);
          return;
        }
        window.location.assign(redirectTo);
      } catch (err: any) {
        setAuthError(err?.message || "Google sign-in failed");
        setIsLoading(false);
      }
    };

    window.__onNativeGoogleSignInError = (message: string) => {
      setAuthError(message || "Google sign-in cancelled");
      setIsLoading(false);
    };

    return () => {
      delete window.__onNativeGoogleSignInSuccess;
      delete window.__onNativeGoogleSignInError;
    };
  }, [redirectTo]);

  const handleGoogleLogin = () => {
    setIsLoading(true);
    setAuthError("");
    if (typeof window !== "undefined" && window.AndroidAuth?.signInWithGoogle) {
      window.AndroidAuth.signInWithGoogle();
      return;
    }
    window.location.href = `/api/auth/google?next=${encodeURIComponent(redirectTo)}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setAuthError("");
    try {
      const res =
        mode === "login"
          ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
          : await supabase.auth.signUp({ email: email.trim(), password });

      if (res.error) {
        setAuthError(res.error.message || "Authentication failed");
        setIsLoading(false);
        return;
      }

      if (res.data?.session) {
        window.location.assign(redirectTo);
      } else {
        setAuthError("Unable to create session. Please try again.");
        setIsLoading(false);
      }
    } catch (err: any) {
      setAuthError(err?.message || "Authentication failed");
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-sm mx-auto px-4 animate-in fade-in zoom-in duration-300">
      <div className="bg-white/95 backdrop-blur-xl p-6 sm:p-7 rounded-3xl shadow-[0_20px_50px_-12px_rgba(0,0,0,0.08)] border border-slate-200/70">
        <div className="text-center mb-5">
          <div className="w-11 h-11 bg-gradient-to-tr from-devo-50 to-devo-100 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-sm">
            <Globe className="w-5 h-5 text-devo-600" />
          </div>
          <h2 className="text-xl sm:text-2xl font-outfit font-black text-devo-950 tracking-tight">
            Devotional Hub
          </h2>
          <p className="text-devo-800 mt-1 text-[10px] font-black uppercase tracking-[0.2em] opacity-50">
            Self-Hosted Secure Access
          </p>
        </div>

        <div className="space-y-3.5">
          {authError && (
            <div className="p-3 bg-red-50 text-red-700 text-xs font-bold rounded-xl flex items-center border border-red-100">
              <AlertCircle className="w-4 h-4 mr-2 shrink-0" />
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-2.5 bg-white hover:bg-slate-50 border border-slate-200 hover:border-devo-400 text-slate-800 font-bold py-2.5 rounded-xl transition-all hover:shadow-md active:scale-[0.98] disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.84z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335"/>
            </svg>
            <span className="text-sm tracking-tight">Sign in with Google</span>
          </button>

          <div className="flex items-center gap-3">
            <div className="h-px bg-slate-200 flex-1" />
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">or</span>
            <div className="h-px bg-slate-200 flex-1" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-2.5">
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                autoComplete="email"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 focus:border-devo-400 focus:outline-none text-slate-800 text-sm bg-slate-50/50 focus:bg-white transition-colors"
              />
            </div>

            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 focus:border-devo-400 focus:outline-none text-slate-800 text-sm bg-slate-50/50 focus:bg-white transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full flex items-center justify-center gap-2 bg-devo-600 hover:bg-devo-700 text-white font-black py-2.5 rounded-xl transition-all hover:shadow-md active:scale-[0.98] disabled:opacity-50"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              <span className="text-sm tracking-tight">
                {mode === "login" ? "Sign In" : "Create Account"}
              </span>
            </button>
          </form>

          <div className="text-center pt-0.5">
            <button
              type="button"
              onClick={() => {
                setMode(mode === "login" ? "signup" : "login");
                setAuthError("");
              }}
              className="text-xs font-semibold text-devo-700 hover:underline"
            >
              {mode === "login"
                ? "Need an account? Create one"
                : "Already have an account? Sign in"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
