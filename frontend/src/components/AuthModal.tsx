import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { BRAND } from "../config/brand";
import {
  loginEmail,
  loginGoogle,
  registerEmail,
  requestMagicLink,
  verifyMagicLink,
} from "../lib/auth";
import type { UserResponse } from "../types/geopulse";

type AuthMode = "login" | "register" | "magic";

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: { theme?: string; size?: string; width?: number; text?: string }
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

interface Props {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: UserResponse) => void;
  contextMessage?: string | null;
  initialMagicToken?: string | null;
}

const GOOGLE_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
)?.trim();

export function AuthModal({
  open,
  onClose,
  onAuthenticated,
  contextMessage,
  initialMagicToken,
}: Props) {
  const [mode, setMode] = useState<AuthMode>(initialMagicToken ? "magic" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [magicToken, setMagicToken] = useState(initialMagicToken ?? "");
  const [magicSentMsg, setMagicSentMsg] = useState<string | null>(null);
  const [showTokenEntry, setShowTokenEntry] = useState(Boolean(initialMagicToken));

  const [showDevGoogle, setShowDevGoogle] = useState(false);
  const [googleIdTokenInput, setGoogleIdTokenInput] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialMagicToken) {
      setMode("magic");
      setMagicToken(initialMagicToken);
      setShowTokenEntry(true);
    }
  }, [initialMagicToken]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Initialize official Google Sign-In button only when VITE_GOOGLE_CLIENT_ID is set
  useEffect(() => {
    if (!open || !GOOGLE_CLIENT_ID) return;
    let cancelled = false;

    const initButton = () => {
      if (cancelled || !googleBtnRef.current || !window.google?.accounts?.id) return;
      googleBtnRef.current.innerHTML = "";
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (response) => {
          if (!response.credential) return;
          setSubmitting(true);
          setErrorMsg(null);
          try {
            const auth = await loginGoogle(response.credential);
            onAuthenticated(auth.user);
            onClose();
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : String(err));
          } finally {
            setSubmitting(false);
          }
        },
      });
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        width: 340,
        text: "continue_with",
      });
    };

    if (window.google?.accounts?.id) {
      initButton();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-lokapas-gsi="true"]'
    );
    if (existingScript) {
      existingScript.addEventListener("load", initButton);
      return () => {
        cancelled = true;
        existingScript.removeEventListener("load", initButton);
      };
    }

    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.lokapasGsi = "true";
    script.addEventListener("load", initButton);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
      script.removeEventListener("load", initButton);
    };
  }, [open, onAuthenticated, onClose]);

  if (!open) return null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const auth =
        mode === "register"
          ? await registerEmail(email, password, fullName)
          : await loginEmail(email, password);
      onAuthenticated(auth.user);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setMagicSentMsg(null);
    try {
      const res = await requestMagicLink(email, fullName);
      setMagicSentMsg(res.message);
      setShowTokenEntry(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyMagicToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const auth = await verifyMagicLink(magicToken);
      onAuthenticated(auth.user);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDevGoogleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleIdTokenInput.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const auth = await loginGoogle(googleIdTokenInput);
      onAuthenticated(auth.user);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs dark:bg-slate-950/80"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Masuk ke Akun LokaPas"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden dark:border-slate-800 dark:bg-slate-950"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
              Masuk ke {BRAND.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {contextMessage ??
                "Simpan kandidat lokasi, catat harga sewa ruko, dan pantau cabang yang sudah buka."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-900 dark:hover:text-white"
            aria-label="Tutup jendela masuk"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Mode Tabs */}
          <div
            className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900"
            role="tablist"
            aria-label="Pilih cara masuk"
          >
            {(
              [
                { id: "login", label: "Masuk" },
                { id: "register", label: "Daftar" },
                { id: "magic", label: "Tautan Email" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={mode === tab.id}
                onClick={() => {
                  setMode(tab.id);
                  setErrorMsg(null);
                }}
                className={`min-h-[36px] rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                  mode === tab.id
                    ? "bg-white text-teal-700 shadow-2xs dark:bg-slate-800 dark:text-teal-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === "magic" ? (
            <div className="space-y-4">
              {magicSentMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{magicSentMsg}</span>
                </div>
              )}

              <form onSubmit={handleRequestMagicLink} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Alamat Email
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="nama@usaha.id"
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-teal-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nama Lengkap (opsional untuk akun baru)
                  </label>
                  <div className="relative">
                    <User
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Budi Santoso"
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-teal-400"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-teal-500 disabled:opacity-60 transition"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  )}
                  Kirim Tautan Masuk
                </button>
              </form>

              <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowTokenEntry((v) => !v)}
                  className="text-xs font-semibold text-teal-700 hover:underline dark:text-teal-300"
                >
                  {showTokenEntry
                    ? "Sembunyikan input token tautan"
                    : "Sudah punya token dari tautan email?"}
                </button>

                {showTokenEntry && (
                  <form onSubmit={handleVerifyMagicToken} className="mt-2.5 space-y-2.5">
                    <div className="relative">
                      <KeyRound
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        required
                        minLength={10}
                        value={magicToken}
                        onChange={(e) => setMagicToken(e.target.value)}
                        placeholder="Tempel token tautan masuk di sini"
                        className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-60 dark:border-teal-500/30 dark:bg-teal-500/15 dark:text-teal-200 transition"
                    >
                      Verifikasi Token Tautan
                    </button>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              {mode === "register" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Nama Lengkap
                  </label>
                  <div className="relative">
                    <User
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Budi Santoso"
                      className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-teal-400"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Alamat Email
                </label>
                <div className="relative">
                  <Mail
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@usaha.id"
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-teal-400"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Kata Sandi {mode === "register" ? "(minimal 8 karakter)" : ""}
                </label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    type="password"
                    required
                    minLength={mode === "register" ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-stone-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-hidden dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-teal-400"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-teal-500 disabled:opacity-60 transition"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === "register" ? "Buat Akun LokaPas" : "Masuk ke Akun"}
              </button>
            </form>
          )}

          {/* Google OAuth Section */}
          <div className="border-t border-slate-200 pt-4 space-y-2.5 dark:border-slate-800">
            <div className="text-center text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Atau lanjutkan dengan Google
            </div>

            {GOOGLE_CLIENT_ID ? (
              <div ref={googleBtnRef} className="flex justify-center min-h-[40px]" />
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowDevGoogle((v) => !v)}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 transition"
                >
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-100 text-[10px] font-extrabold text-teal-700 dark:bg-slate-800 dark:text-teal-300">
                    G
                  </span>
                  <span>Lanjutkan dengan Google</span>
                </button>

                {showDevGoogle && (
                  <form
                    onSubmit={handleDevGoogleSubmit}
                    className="rounded-xl border border-slate-200 bg-stone-50/80 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-900/70"
                  >
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      `VITE_GOOGLE_CLIENT_ID` belum diatur di lingkungan ini. Tempel Google ID
                      Token untuk verifikasi langsung melalui server.
                    </p>
                    <input
                      type="text"
                      value={googleIdTokenInput}
                      onChange={(e) => setGoogleIdTokenInput(e.target.value)}
                      placeholder="Tempel Google ID token..."
                      className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={submitting || googleIdTokenInput.trim().length < 10}
                      className="min-h-[36px] w-full rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
                    >
                      Verifikasi Token Google
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
