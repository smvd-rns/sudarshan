"use client";

import { useState, useEffect } from "react";
import { Loader2, User, Phone, MapPin, X, Save, CheckCircle, LogOut, Cpu, Link, Lock, KeyRound, ChevronDown, Eye, EyeOff } from "lucide-react";

interface ProfileEditProps {
  session: any;
  profile: any;
  isBcdb: boolean;
  onUpdate: () => Promise<void>;
  onClose: () => void;
}

const MAPPING_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes cache TTL
let mappingCache: {
  userId: string;
  isBcdb: boolean;
  machines: any[];
  mappings: any[];
  fetchedAt: number;
} | null = null;

export default function ProfileEdit({ session, profile, isBcdb, onUpdate, onClose }: ProfileEditProps) {
  const [name, setName] = useState(profile?.full_name || "");
  const [mobile, setMobile] = useState(profile?.mobile || "");
  const [temple, setTemple] = useState(profile?.temple || "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // Change password states
  const [showPasswordSection, setShowPasswordSection] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const isGoogleUser =
    session?.user?.app_metadata?.provider === "google" ||
    (Array.isArray(session?.user?.app_metadata?.providers) &&
      session.user.app_metadata.providers.includes("google"));

  // Biometric machine mapping states
  const [machines, setMachines] = useState<any[]>([]);
  const [mappings, setMappings] = useState<any[]>([]);
  const [loadingMachines, setLoadingMachines] = useState(false);
  const [isBcdbVerified, setIsBcdbVerified] = useState(false);
  const [machineInputs, setMachineInputs] = useState<Record<string, string>>({});
  const [mappingErrors, setMappingErrors] = useState<Record<string, string>>({});
  const [submittingMachines, setSubmittingMachines] = useState<Record<string, boolean>>({});

  // Sync state if profile data arrives late
  useEffect(() => {
    if (profile) {
      if (profile.full_name) setName(profile.full_name);
      if (profile.mobile) setMobile(profile.mobile);
      if (profile.temple) setTemple(profile.temple);
    }
  }, [profile]);

  // Fetch machines and mappings if user is BCDB registered
  useEffect(() => {
    if (isBcdb && session?.access_token) {
      const now = Date.now();
      const currentUserId = session?.user?.id || "";
      
      // Use cached data if available and fresh
      if (
        mappingCache && 
        mappingCache.userId === currentUserId && 
        (now - mappingCache.fetchedAt < MAPPING_CACHE_TTL_MS)
      ) {
        setIsBcdbVerified(mappingCache.isBcdb);
        setMachines(mappingCache.machines);
        setMappings(mappingCache.mappings);
        
        const initialInputs: Record<string, string> = {};
        mappingCache.mappings.forEach((m: any) => {
          initialInputs[m.machine_id] = m.zk_user_id;
        });
        setMachineInputs(initialInputs);
        return;
      }

      const fetchMachinesAndMappings = async () => {
        setLoadingMachines(true);
        try {
          // Added ?v=1 to bypass browser-cached 308 Permanent Redirect from earlier trailingSlash config
          const res = await fetch("/api/user/attendance-mapping?v=1", {
            headers: {
              "Authorization": `Bearer ${session.access_token}`
            }
          });
          if (res.ok) {
            const data = await res.json();
            if (data.isBcdb) {
              setIsBcdbVerified(true);
              const fetchedMachines = data.machines || [];
              const fetchedMappings = data.mappings || [];
              setMachines(fetchedMachines);
              setMappings(fetchedMappings);
              
              // Prefill machineInputs with existing mappings
              const initialInputs: Record<string, string> = {};
              fetchedMappings.forEach((m: any) => {
                initialInputs[m.machine_id] = m.zk_user_id;
              });
              setMachineInputs(initialInputs);

              // Update Cache
              mappingCache = {
                userId: currentUserId,
                isBcdb: true,
                machines: fetchedMachines,
                mappings: fetchedMappings,
                fetchedAt: Date.now()
              };
            } else {
              setIsBcdbVerified(false);
              mappingCache = {
                userId: currentUserId,
                isBcdb: false,
                machines: [],
                mappings: [],
                fetchedAt: Date.now()
              };
            }
          } else {
            setIsBcdbVerified(false);
          }
        } catch (err) {
          console.error("Error fetching machines/mappings:", err);
          setIsBcdbVerified(false);
        } finally {
          setLoadingMachines(false);
        }
      };
      fetchMachinesAndMappings();
    }
  }, [isBcdb, session]);

  const handleLinkMachine = async (machineId: string) => {
    const zkUserId = machineInputs[machineId]?.trim();
    if (!zkUserId) {
      setMappingErrors(prev => ({ ...prev, [machineId]: "ID cannot be empty" }));
      return;
    }

    setSubmittingMachines(prev => ({ ...prev, [machineId]: true }));
    setMappingErrors(prev => ({ ...prev, [machineId]: "" }));

    try {
      const res = await fetch("/api/user/attendance-mapping?v=1", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${session.access_token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ machineId, zkUserId })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to link machine");
      }

      setMappings(prev => {
        const nextMappings = [...prev, data.mapping];
        if (mappingCache && mappingCache.userId === (session?.user?.id || "")) {
          mappingCache.mappings = nextMappings;
        }
        return nextMappings;
      });
    } catch (err: any) {
      setMappingErrors(prev => ({ ...prev, [machineId]: err.message }));
    } finally {
      setSubmittingMachines(prev => ({ ...prev, [machineId]: false }));
    }
  };

  const handleChangePassword = async () => {
    setPasswordError("");
    setPasswordSuccess("");
    if (newPassword.length < 6) {
      setPasswordError("New password must be at least 6 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }

    setPasswordLoading(true);
    try {
      const res = await fetch("/api/auth/local", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { "Authorization": `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          action: "changePassword",
          currentPassword,
          newPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok || json.error) {
        throw new Error(json?.error?.message || "Failed to update password");
      }
      setPasswordSuccess("Password updated successfully!");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      setPasswordError(err?.message || "Failed to update password");
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError("");
    setSuccess(false);

    try {
      const response = await fetch("/api/admin/profile", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${session.access_token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          full_name: name,
          mobile,
          temple
        })
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to update profile");
      }

      await onUpdate();
      setSuccess(true);
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300">
      <div className="bg-white w-full max-w-md rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300 max-h-[92vh] flex flex-col">
        <div className="relative p-5 sm:p-6 overflow-y-auto flex-1">
          <button 
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-devo-600 hover:bg-devo-50 rounded-full transition-all"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-3 mb-4 pr-8">
            <div className="w-10 h-10 bg-devo-50 rounded-xl flex items-center justify-center text-devo-600 shrink-0">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-outfit font-black text-devo-950 tracking-tight leading-tight">My Profile</h2>
              <p className="text-slate-400 font-bold text-[10px] uppercase tracking-widest">Account Settings</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {error && (
              <div className="p-2.5 bg-red-50 text-red-700 text-xs font-bold rounded-xl border border-red-100 animate-shake">
                {error}
              </div>
            )}

            {success && (
              <div className="p-2.5 bg-green-50 text-green-700 text-xs font-bold rounded-xl border border-green-100 flex items-center gap-2">
                <CheckCircle className="w-4 h-4" /> Profile updated successfully!
              </div>
            )}

            <div className="space-y-2.5">
              <div className="relative group">
                <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 group-focus-within:text-devo-500 transition-colors" />
                <input 
                  type="text" 
                  required
                  placeholder="Full Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 bg-slate-50/70 border border-slate-200 focus:border-devo-500 focus:bg-white rounded-xl outline-none font-bold text-sm transition-all placeholder:text-slate-400"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="relative group">
                  <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 group-focus-within:text-devo-500 transition-colors" />
                  <input 
                    type="tel" 
                    required
                    placeholder="Mobile Number"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    className="w-full pl-10 pr-3 py-2.5 bg-slate-50/70 border border-slate-200 focus:border-devo-500 focus:bg-white rounded-xl outline-none font-bold text-sm transition-all placeholder:text-slate-400"
                  />
                </div>

                <div className="relative group">
                  <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 group-focus-within:text-devo-500 transition-colors" />
                  <input 
                    type="text" 
                    required
                    placeholder="Temple / Center Name"
                    value={temple}
                    onChange={(e) => setTemple(e.target.value)}
                    className="w-full pl-10 pr-3 py-2.5 bg-slate-50/70 border border-slate-200 focus:border-devo-500 focus:bg-white rounded-xl outline-none font-bold text-sm transition-all placeholder:text-slate-400"
                  />
                </div>
              </div>
            </div>

            {isBcdb && (isBcdbVerified || loadingMachines) && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-outfit font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-devo-500" />
                    Biometric Machine Mapping
                  </h3>
                </div>

                {loadingMachines ? (
                  <div className="flex items-center justify-center py-2.5 gap-2 text-slate-400 text-[10px] font-bold uppercase tracking-wider">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-devo-500" />
                    Loading machines...
                  </div>
                ) : machines.length === 0 ? (
                  <div className="text-[10px] text-slate-400 font-bold uppercase py-2 bg-slate-50 rounded-xl text-center">
                    No active physical machines found.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {machines.map((machine) => {
                      const existing = mappings.find(m => m.machine_id === machine.id);
                      const isMapped = !!existing;
                      const zkUserId = machineInputs[machine.id] || "";
                      const errorMsg = mappingErrors[machine.id];
                      const isSubmitting = submittingMachines[machine.id];

                      return (
                        <div key={machine.id} className="p-2.5 bg-slate-50/80 border border-slate-200/80 rounded-xl space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-black text-slate-700 truncate" title={machine.description}>
                              {machine.description}
                            </span>
                            {isMapped ? (
                              <span className="flex items-center gap-1 text-[9px] font-black text-green-700 bg-green-50 border border-green-200 px-1.5 py-0.5 rounded-full uppercase tracking-wider shrink-0">
                                <Lock className="w-2.5 h-2.5" /> Mapped
                              </span>
                            ) : (
                              <span className="text-[9px] font-black text-amber-600 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full uppercase tracking-wider shrink-0">
                                Unlinked
                              </span>
                            )}
                          </div>

                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              disabled={isMapped || isSubmitting}
                              placeholder={isMapped ? "Mapped ID" : "Machine ID"}
                              value={zkUserId}
                              onChange={(e) => setMachineInputs(prev => ({ ...prev, [machine.id]: e.target.value }))}
                              className={`flex-1 min-w-0 px-2.5 py-1.5 border rounded-lg outline-none font-bold text-xs transition-all ${
                                isMapped
                                  ? "bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed"
                                  : "bg-white border-slate-200 focus:border-devo-500 placeholder:text-slate-300"
                              }`}
                            />
                            {!isMapped && (
                              <button
                                type="button"
                                disabled={isSubmitting || !zkUserId.trim()}
                                onClick={() => handleLinkMachine(machine.id)}
                                className="px-2.5 bg-devo-600 hover:bg-devo-700 text-white font-black text-[10px] rounded-lg uppercase tracking-wider disabled:bg-slate-200 disabled:text-slate-400 active:scale-95 transition-all flex items-center gap-1 shrink-0"
                              >
                                {isSubmitting ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Link className="w-3 h-3" />
                                )}
                                Link
                              </button>
                            )}
                          </div>

                          {errorMsg && (
                            <p className="text-[9px] font-black text-red-600 uppercase tracking-wider">
                              {errorMsg}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setShowPasswordSection(prev => !prev);
                  setPasswordError("");
                  setPasswordSuccess("");
                }}
                className="w-full flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-slate-50 text-slate-700 transition-colors"
              >
                <span className="text-[11px] font-outfit font-black uppercase tracking-wider flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-devo-500" />
                  Change Password
                </span>
                <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${showPasswordSection ? "rotate-180" : ""}`} />
              </button>

              {showPasswordSection && (
                <div className="mt-2 p-3 bg-slate-50/80 border border-slate-200/80 rounded-xl space-y-2">
                  {passwordError && (
                    <p className="text-[11px] font-bold text-red-600 bg-red-50 border border-red-100 px-2.5 py-1.5 rounded-lg">
                      {passwordError}
                    </p>
                  )}
                  {passwordSuccess && (
                    <p className="text-[11px] font-bold text-green-700 bg-green-50 border border-green-100 px-2.5 py-1.5 rounded-lg flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5" /> {passwordSuccess}
                    </p>
                  )}
                  {isGoogleUser ? (
                    <p className="text-[11px] font-semibold text-slate-500 px-0.5">
                      Signed in with Google — enter a new password below to set/update it.
                    </p>
                  ) : (
                    <div className="relative">
                      <input
                        type={showCurrentPassword ? "text" : "password"}
                        placeholder="Current Password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        autoComplete="current-password"
                        className="w-full pl-3 pr-9 py-2 bg-white border border-slate-200 focus:border-devo-500 rounded-lg outline-none font-semibold text-xs placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPassword(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        title={showCurrentPassword ? "Hide password" : "Show password"}
                      >
                        {showCurrentPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="relative">
                      <input
                        type={showNewPassword ? "text" : "password"}
                        placeholder="New Password (min 6)"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        className="w-full pl-3 pr-9 py-2 bg-white border border-slate-200 focus:border-devo-500 rounded-lg outline-none font-semibold text-xs placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        title={showNewPassword ? "Hide password" : "Show password"}
                      >
                        {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? "text" : "password"}
                        placeholder="Confirm New Password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        className="w-full pl-3 pr-9 py-2 bg-white border border-slate-200 focus:border-devo-500 rounded-lg outline-none font-semibold text-xs placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        title={showConfirmPassword ? "Hide password" : "Show password"}
                      >
                        {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={passwordLoading || !newPassword || !confirmPassword}
                    onClick={handleChangePassword}
                    className="w-full py-2 bg-slate-800 hover:bg-black disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-[10px] uppercase tracking-wider rounded-lg transition-all flex items-center justify-center gap-1.5"
                  >
                    {passwordLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Update Password"}
                  </button>
                </div>
              )}
            </div>

            <div className="pt-2 flex items-center gap-2.5">
              <button 
                disabled={isSubmitting || success}
                className="flex-1 bg-gradient-to-r from-devo-600 to-devo-800 hover:from-devo-700 hover:to-black text-white font-black py-3 rounded-xl shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 tracking-wider uppercase text-xs"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4" /> Save Changes</>}
              </button>

              <button 
                type="button"
                onClick={async () => { 
                  const { supabase } = await import("@/lib/supabase");
                  await supabase.auth.signOut(); 
                  window.location.href = "/"; 
                }}
                className="px-3.5 py-3 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100 text-red-600 font-black text-[10px] uppercase tracking-wider flex items-center gap-1.5 transition-all shrink-0"
                title="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
