import { cookies } from "next/headers";
import { ANDROID_COOKIE } from "@/modules/app/android";
import { json, route } from "@/server/http/handler";
import { getAccessView } from "@/server/services/account-access";
import { paypalConfigured } from "@/server/integrations/paypal";
import { paymentsOf } from "@/server/services/paypal-billing";

/**
 * Where the person's access stands: the status, the dates, the points. Inside the Android app (Google Play rules) no price and no way to pay
 * are given, only the status.
 */
export const GET = route({}, async ({ userId }) => {
  const view = await getAccessView(userId ?? "");
  const android = (await cookies()).get(ANDROID_COOKIE)?.value === "android";
  return json({ ...view, android, canPay: !android && paypalConfigured(), payments: android ? [] : await paymentsOf(userId ?? ""), price: android ? null : { amount: 10, currency: "USD", period: "month" }, supportEmail: android ? null : view.supportEmail });
});
