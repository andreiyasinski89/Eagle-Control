import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { ApiError } from "@/server/http/errors";
import { ANDROID_COOKIE } from "@/modules/app/android";
import { json, route } from "@/server/http/handler";
import { startSubscription } from "@/server/services/paypal-billing";

/** Returns the PayPal page for the person to approve the subscription. Never inside the Android app (Google Play rules). */
export const POST = route({ rateLimit: { limit: 10, windowMs: 60_000 } }, async ({ userId }) => {
  if ((await cookies()).get(ANDROID_COOKIE)?.value === "android") throw new ApiError(403, "not_in_app", "Not available here");
  return json(await startSubscription(userId ?? "", env().APP_URL.replace(/\/$/, "")));
});
