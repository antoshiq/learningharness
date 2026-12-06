import { createInvite, listInvites } from "@/server/auth";
import { handleAdmin, json } from "@/server/http";
import { currentUser } from "@/server/user-context";

export const GET = () => handleAdmin(() => json({ invites: listInvites() }));

export const POST = (req: Request) =>
  handleAdmin(async () => {
    const body = (await req.json().catch(() => ({}))) as {
      code?: string;
      label?: string;
      maxUses?: number;
      expiresInDays?: number | null;
    };
    const invite = createInvite({
      code: body.code,
      label: body.label,
      maxUses: body.maxUses,
      expiresInDays: body.expiresInDays,
      createdBy: currentUser()!.id,
    });
    return json({ invite }, 201);
  });
