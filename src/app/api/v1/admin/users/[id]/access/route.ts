import { json, parseBody, route } from "@/server/http/handler";
import { accessActionSchema, adminAccessAction } from "@/server/services/admin-access";
import { requireFreshAdmin } from "@/server/services/admin-stepup";

/** The platform owner makes a person's access free (for good or until a day, with a reason), extends it up to a day, or takes the free access away. */
export const POST = route<{ id: string }>({ rateLimit: { limit: 30, windowMs: 60_000 } }, async ({ req, params, userId }) => (await requireFreshAdmin(userId ?? ""), json(await adminAccessAction(userId ?? "", params.id, await parseBody(req, accessActionSchema)))));
