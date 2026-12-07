// Hand-off of code into the sandbox: opens inline beside an active lesson
// when a lesson side panel listens for it, otherwise opens /sandbox in a tab.
import type { Language } from "./types";

export const SANDBOX_INCOMING = "tutor.sandbox.incoming";
export const INLINE_SANDBOX_EVENT = "tutor:inline-sandbox";

export function sandboxLanguage(lang: string | undefined): Language | null {
  if (!lang) return null;
  const l = lang.toLowerCase();
  if (l === "python" || l === "py" || l === "python3") return "python";
  if (l === "javascript" || l === "js" || l === "node" || l === "mjs") return "javascript";
  if (l === "sql" || l === "postgresql" || l === "postgres" || l === "psql" || l === "pgsql" || l === "plpgsql") return "sql";
  return null;
}

export function openInSandboxNewTab(language: Language, code: string) {
  try {
    localStorage.setItem(SANDBOX_INCOMING, JSON.stringify({ language, code, at: Date.now() }));
  } catch {}
  window.open("/sandbox?incoming=1", "_blank", "noopener");
}

export function openInSandbox(language: Language, code: string) {
  if (typeof window !== "undefined") {
    const ev = new CustomEvent(INLINE_SANDBOX_EVENT, { detail: { language, code }, cancelable: true });
    window.dispatchEvent(ev);
    if (ev.defaultPrevented) return;
  }
  openInSandboxNewTab(language, code);
}
