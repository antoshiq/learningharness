import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AUTH_COOKIE } from "@/lib/auth";
import { deleteSession } from "@/server/auth";
import { isMultiUser } from "@/server/user-context";

export async function POST() {
  if (isMultiUser()) {
    const jar = await cookies();
    deleteSession(jar.get(AUTH_COOKIE)?.value);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(AUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
