import { changeOwnPassword } from "@/server/auth";
import { handle, json } from "@/server/http";
import { currentUser, isMultiUser } from "@/server/user-context";

export const POST = (req: Request) =>
  handle(async () => {
    if (!isMultiUser()) return json({ error: "Многопользовательский режим не включён" }, 404);
    const user = currentUser()!;
    const body = (await req.json().catch(() => ({}))) as { currentPassword?: string; newPassword?: string };
    changeOwnPassword(user.id, String(body.currentPassword ?? ""), String(body.newPassword ?? ""));
    return json({ ok: true });
  });
