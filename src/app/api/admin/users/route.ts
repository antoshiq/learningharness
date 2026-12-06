import { listUsersWithStats } from "@/server/auth";
import { handleAdmin, json } from "@/server/http";

export const GET = () => handleAdmin(() => json({ users: listUsersWithStats() }));
