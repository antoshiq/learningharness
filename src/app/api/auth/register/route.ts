import { NextResponse } from "next/server";
import { AUTH_COOKIE } from "@/lib/auth";
import { checkRateLimit, clientIp, createSession, registerUser } from "@/server/auth";
import { errorResponse, json } from "@/server/http";
import { isMultiUser } from "@/server/user-context";

export async function POST(req: Request) {
  if (!isMultiUser()) return json({ error: "Регистрация отключена в локальном режиме" }, 404);
  try {
    checkRateLimit(`register:${clientIp(req)}`, 10);
    const body = (await req.json().catch(() => ({}))) as {
      username?: string;
      password?: string;
      inviteCode?: string;
    };
    const user = registerUser({
      username: String(body.username ?? ""),
      password: String(body.password ?? ""),
      inviteCode: String(body.inviteCode ?? ""),
    });
    const { token } = createSession(user.id);
    const res = NextResponse.json(
      {
        ok: true,
        user: { id: user.id, username: user.username, role: user.role, canUseSharedModel: user.canUseSharedModel },
      },
      { status: 201 },
    );
    res.cookies.set(AUTH_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.headers.get("x-forwarded-proto") === "https" || req.url.startsWith("https://"),
      path: "/",
      maxAge: 60 * 60 * 24 * 90,
    });
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
