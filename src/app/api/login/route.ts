import { NextResponse } from "next/server";
import { AUTH_COOKIE, safeEqual, tokenFor } from "@/lib/auth";
import { authenticateUser, checkRateLimit, clientIp, createSession } from "@/server/auth";
import { errorResponse } from "@/server/http";
import { isMultiUser } from "@/server/user-context";

// Brute-force guard for legacy single-user LAN mode.
const g = globalThis as unknown as { __tutorLogin?: number[] };
const attempts = (g.__tutorLogin ??= []);

function isSecure(req: Request): boolean {
  return req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https://");
}

export async function POST(req: Request) {
  if (isMultiUser()) {
    try {
      checkRateLimit(`login:${clientIp(req)}`, 12);
      const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
      const user = authenticateUser(String(body.username ?? ""), String(body.password ?? ""));
      const { token } = createSession(user.id);
      const res = NextResponse.json({
        ok: true,
        user: { id: user.id, username: user.username, role: user.role, canUseSharedModel: user.canUseSharedModel },
      });
      res.cookies.set(AUTH_COOKIE, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: isSecure(req),
        path: "/",
        maxAge: 60 * 60 * 24 * 90,
      });
      return res;
    } catch (e) {
      return errorResponse(e);
    }
  }

  const password = process.env.TUTOR_LAN_PASSWORD;
  if (!password) return NextResponse.json({ ok: true });

  const now = Date.now();
  while (attempts.length && now - attempts[0] > 60_000) attempts.shift();
  if (attempts.length >= 8) {
    return NextResponse.json({ error: "Слишком много попыток. Подожди минуту." }, { status: 429 });
  }
  attempts.push(now);

  const body = (await req.json().catch(() => ({}))) as { password?: string };
  if (!safeEqual(String(body.password ?? "").trim(), password)) {
    return NextResponse.json({ error: "Неверный пароль" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(AUTH_COOKIE, tokenFor(password), {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecure(req),
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}
