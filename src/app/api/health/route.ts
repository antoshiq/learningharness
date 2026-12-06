import { NextResponse } from "next/server";
import { isMultiUser } from "@/server/user-context";

export function GET() {
  return NextResponse.json(
    {
      ok: true,
      multiUser: isMultiUser(),
      uptimeSec: Math.round(process.uptime()),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
