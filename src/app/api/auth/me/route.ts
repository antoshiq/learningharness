import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { AUTH_COOKIE } from "@/lib/auth";
import { ensureAdminAccount, getUserBySessionToken } from "@/server/auth";
import { isMultiUser } from "@/server/user-context";

export async function GET() {
  if (!isMultiUser()) {
    return NextResponse.json({
      multiUser: false,
      lanPassword: !!process.env.TUTOR_LAN_PASSWORD,
      user: null,
    });
  }
  ensureAdminAccount();
  const jar = await cookies();
  const user = getUserBySessionToken(jar.get(AUTH_COOKIE)?.value);
  return NextResponse.json({
    multiUser: true,
    lanPassword: false,
    user: user
      ? { id: user.id, username: user.username, role: user.role, canUseSharedModel: user.canUseSharedModel }
      : null,
  });
}
