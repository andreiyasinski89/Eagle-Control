import { json, route } from "@/server/http/handler";
import { cancelMine } from "@/server/services/paypal-billing";

/** Cancels the subscription at PayPal; access stays until the end of the paid period. */
export const POST = route({ rateLimit: { limit: 10, windowMs: 60_000 } }, async ({ userId }) => (await cancelMine(userId ?? ""), json({ ok: true })));
