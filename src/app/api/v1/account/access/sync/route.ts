import { json, route } from "@/server/http/handler";
import { syncUser } from "@/server/services/paypal-billing";

/** Reads the person's subscription from PayPal (used when they come back from the PayPal page). */
export const POST = route({ rateLimit: { limit: 20, windowMs: 60_000 } }, async ({ userId }) => json(await syncUser(userId ?? "")));
