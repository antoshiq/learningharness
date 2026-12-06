import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, safeEqual, SESSION_TOKEN_RE, tokenFor } from "@/lib/auth";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PUBLIC_MULTIUSER_PATHS = new Set([
  "/login",
  "/robots.txt",
  "/api/health",
  "/api/login",
  "/api/auth/me",
  "/api/auth/register",
  "/api/auth/logout",
  "/api/pdf-worker",
  "/manifest.webmanifest",
]);

/**
 * Access control:
 * - multi-user mode (TUTOR_MULTIUSER=1): every request needs a session cookie (verified in API routes against auth.db).
 * - local mode (default): the server listens on 127.0.0.1 only; requests whose Host is not local are refused.
 * - LAN mode (phone access): every request needs the password cookie.
 * - state-changing API calls must come from the app's own origin (CSRF guard).
 */
export function proxy(req: NextRequest) {
  const multiUser = process.env.TUTOR_MULTIUSER === "1";
  const password = process.env.TUTOR_LAN_PASSWORD;
  const path = req.nextUrl.pathname;
  const host = req.headers.get("host") ?? "";
  const forwardedHost = req.headers.get("x-forwarded-host") ?? "";
  const hostname = host.replace(/:\d+$/, "");

  if (!multiUser && !password && !LOCAL_HOSTS.has(hostname)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  if (path.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("origin");
    if (origin) {
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {}
      const allowed = new Set([host, ...forwardedHost.split(",").map((h) => h.trim())].filter(Boolean));
      if (!allowed.has(originHost)) return NextResponse.json({ error: "Запрос с чужого сайта отклонён" }, { status: 403 });
    }
  }

  if (multiUser) {
    if (PUBLIC_MULTIUSER_PATHS.has(path)) return NextResponse.next();
    const token = req.cookies.get(AUTH_COOKIE)?.value;
    if (token && SESSION_TOKEN_RE.test(token)) return NextResponse.next();
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Нужен вход" }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (!password) return NextResponse.next();
  if (path === "/login" || path === "/robots.txt" || path === "/api/health" || path === "/api/login" || path === "/api/auth/me") return NextResponse.next();

  const token = req.cookies.get(AUTH_COOKIE)?.value;
  if (token && safeEqual(token, tokenFor(password))) return NextResponse.next();

  if (path.startsWith("/api/")) return NextResponse.json({ error: "Нужен вход" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  // Static build assets and the app icon need no check.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
