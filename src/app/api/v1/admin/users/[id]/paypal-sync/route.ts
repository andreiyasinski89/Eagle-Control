import { json, route } from "@/server/http/handler";
import { adminPaypalSync } from "@/server/services/admin-access";
import { requireFreshAdmin } from "@/server/services/admin-stepup";

/** The platform owner reads a person's subscription from PayPal by hand. */
export const POST = route<{ id: string }>({ rateLimit: { limit: 30, windowMs: 60_000 } }, async ({ params, userId }) => (await requireFreshAdmin(userId ?? ""), json(await adminPaypalSync(userId ?? "", params.id))));
