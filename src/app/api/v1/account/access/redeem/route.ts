import { json, parseBody, route } from "@/server/http/handler";
import { redeemBonus, redeemSchema } from "@/server/services/account-access";

/** Spends bonus points on months of access (3 points a month), counted after what is already paid. */
export const POST = route({ rateLimit: { limit: 20, windowMs: 60_000 } }, async ({ req, userId }) => json(await redeemBonus(userId ?? "", await parseBody(req, redeemSchema))));
