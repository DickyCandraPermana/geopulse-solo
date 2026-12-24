import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  User,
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
import { AccessibleDialog } from "./ui/AccessibleDialog";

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
    if (open) {
      setErrorMsg(null);
    }
  }, [open]);

  // Initialize official Google Sign-In button only when Google Client ID is set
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
      const res = await requestMagicLink(email);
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

  const inputClass =
    "min-h-[44px] w-full rounded-[10px] border border-line bg-canvas pl-9 pr-3 text-[13px] text-fg placeholder:text-fg-muted focus:border-brand focus:bg-surface focus:outline-hidden";

  return (
    <AccessibleDialog
      open={open}
      onClose={onClose}
      titleId="auth-dialog-title"
      title={`Masuk ke ${BRAND.name}`}
      subtitle={
        contextMessage ??
        "Simpan kandidat lokasi, catat harga sewa ruko, dan pantau cabang yang sudah buka."
      }
      maxWidthClass="max-w-md"
      closeLabel="Tutup jendela masuk"
    >
      <div className="space-y-4">
        {/* Mode Tabs */}
        <div
          className="grid grid-cols-3 gap-1 rounded-[10px] bg-elevated p-1"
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
              className={`min-h-[38px] rounded-[8px] px-2 py-1.5 text-xs font-semibold transition ${
                mode === tab.id
                  ? "bg-surface text-brand shadow-xs"
                  : "text-fg-secondary hover:text-fg"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[10px] border border-status-danger/30 bg-status-danger-soft p-3 text-[13px] text-status-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {mode === "magic" ? (
          <div className="space-y-4">
            {magicSentMsg && (
              <div className="flex items-start gap-2 rounded-[10px] border border-status-safe/30 bg-status-safe-soft p-3 text-[13px] text-status-safe">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{magicSentMsg}</span>
              </div>
            )}

            <form onSubmit={handleRequestMagicLink} className="space-y-3">
              <div>
                <label
                  htmlFor="auth-magic-email"
                  className="mb-1.5 block text-xs font-semibold text-fg-secondary"
                >
                  Alamat Email
                </label>
                <div className="relative">
                  <Mail
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-magic-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@usaha.id"
                    className={inputClass}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 py-2.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Mail className="h-4 w-4" aria-hidden="true" />
                )}
                Kirim Tautan Masuk
              </button>
            </form>

            <div className="border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setShowTokenEntry((v) => !v)}
                className="text-xs font-semibold text-brand hover:underline"
              >
                {showTokenEntry
                  ? "Sembunyikan input token tautan"
                  : "Sudah punya token dari tautan email?"}
              </button>

              {showTokenEntry && (
                <form onSubmit={handleVerifyMagicToken} className="mt-3 space-y-2.5">
                  <div>
                    <label
                      htmlFor="auth-magic-token"
                      className="mb-1.5 block text-xs font-semibold text-fg-secondary"
                    >
                      Token Tautan Email
                    </label>
                    <div className="relative">
                      <KeyRound
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                        aria-hidden="true"
                      />
                      <input
                        id="auth-magic-token"
                        type="text"
                        required
                        minLength={10}
                        value={magicToken}
                        onChange={(e) => setMagicToken(e.target.value)}
                        placeholder="Tempel token tautan masuk di sini"
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-brand/30 bg-brand-soft px-3 py-2 text-[13px] font-semibold text-brand transition hover:opacity-90 disabled:opacity-60"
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
                <label
                  htmlFor="auth-full-name"
                  className="mb-1.5 block text-xs font-semibold text-fg-secondary"
                >
                  Nama Lengkap
                </label>
                <div className="relative">
                  <User
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-full-name"
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Budi Santoso"
                    className={inputClass}
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-xs font-semibold text-fg-secondary"
              >
                Alamat Email
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@usaha.id"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-xs font-semibold text-fg-secondary"
              >
                Kata Sandi {mode === "register" ? "(minimal 8 karakter)" : ""}
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted"
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "register" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "register"
                      ? "Minimal 8 karakter"
                      : "Masukkan kata sandi"
                  }
                  className={inputClass}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] bg-brand px-4 py-2.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {mode === "register" ? "Buat Akun LokaPas" : "Masuk ke Akun"}
            </button>
          </form>
        )}

        {/* Google OAuth Section */}
        <div className="space-y-2.5 border-t border-line pt-4">
          <div className="text-center text-xs font-medium text-fg-muted">
            Atau lanjutkan dengan Google
          </div>

          {GOOGLE_CLIENT_ID ? (
            <div ref={googleBtnRef} className="flex min-h-[40px] justify-center" />
          ) : import.meta.env.DEV ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowDevGoogle((v) => !v)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[10px] border border-line bg-surface px-4 py-2 text-[13px] font-semibold text-fg transition hover:bg-elevated"
              >
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-elevated text-xs font-extrabold text-brand">
                  G
                </span>
                <span>Lanjutkan dengan Google</span>
              </button>

              {showDevGoogle && (
                <form
                  onSubmit={handleDevGoogleSubmit}
                  className="space-y-2.5 rounded-[10px] border border-line bg-canvas p-3"
                >
                  <p className="text-xs leading-relaxed text-fg-secondary">
                    Mode pengembangan lokal: tempel Google ID Token untuk verifikasi langsung melalui server.
                  </p>
                  <label
                    htmlFor="auth-dev-google-token"
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    Google ID Token
                  </label>
                  <input
                    id="auth-dev-google-token"
                    type="text"
                    value={googleIdTokenInput}
                    onChange={(e) => setGoogleIdTokenInput(e.target.value)}
                    placeholder="Tempel Google ID token..."
                    className="min-h-[40px] w-full rounded-[10px] border border-line bg-surface px-3 text-[13px] text-fg focus:border-brand focus:outline-hidden"
                  />
                  <button
                    type="submit"
                    disabled={submitting || googleIdTokenInput.trim().length < 10}
                    className="min-h-[40px] w-full rounded-[10px] bg-brand px-3 py-1.5 text-[13px] font-semibold text-brand-fg transition hover:bg-brand-hover disabled:opacity-50"
                  >
                    Verifikasi Token Google
                  </button>
                </form>
              )}
            </div>
          ) : (
            <p className="rounded-[10px] border border-line bg-canvas px-3 py-2.5 text-center text-xs text-fg-muted">
              Masuk dengan Google belum diaktifkan pada server ini.
            </p>
          )}
        </div>
      </div>
    </AccessibleDialog>
  );
}
