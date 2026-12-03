import { env } from "cloudflare:workers";
import { hashIp } from "../auth/crypto";
import type { Actor } from "../content/store";
import { requireAuth } from "./guard";

export async function actorFrom(locals: App.Locals, request: Request): Promise<Actor> {
  const { user } = requireAuth(locals);
  return {
    id: user.id,
    role: user.role,
    ipHash: await hashIp(request.headers.get("cf-connecting-ip"), env.SESSION_SECRET),
  };
}
