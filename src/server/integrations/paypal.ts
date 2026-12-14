import { env } from "@/lib/env";
import { ApiError } from "@/server/http/errors";
import type { PaypalSub } from "@/modules/access/paypal";

/** The PayPal REST API (Subscriptions). Keys come from the environment only; nothing here is logged. */
const base = () => (env().PAYPAL_ENV === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com");

export const paypalConfigured = (): boolean => !!(env().PAYPAL_CLIENT_ID && env().PAYPAL_CLIENT_SECRET && env().PAYPAL_PLAN_ID_MONTHLY);

let token: { value: string; until: number } | null = null;

async function accessToken(): Promise<string> {
  if (token && token.until > Date.now() + 30_000) return token.value;
  const { PAYPAL_CLIENT_ID: id, PAYPAL_CLIENT_SECRET: secret } = env();
  if (!id || !secret) throw new ApiError(503, "paypal_not_configured", "Online payment is not set up yet");
  const r = await fetch(`${base()}/v1/oauth2/token`, { method: "POST", headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  if (!r.ok) throw new ApiError(502, "paypal_auth", "PayPal did not accept the keys");
  const j = (await r.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return token.value;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base()}${path}`, { method, headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (r.status === 204) return undefined as T;
  if (!r.ok) throw new ApiError(502, "paypal_error", `PayPal answered ${r.status}`);
  return (await r.json()) as T;
}

interface RawSub {
  id: string;
  status: string;
  custom_id?: string;
  billing_info?: { next_billing_time?: string; last_payment?: { time?: string } };
  links?: { rel: string; href: string }[];
}
const date = (s?: string) => (s ? new Date(s) : null);
const toSub = (r: RawSub): PaypalSub & { customId: string | null } => ({ id: r.id, status: r.status, nextBillingTime: date(r.billing_info?.next_billing_time), lastPaymentTime: date(r.billing_info?.last_payment?.time), customId: r.custom_id ?? null });

export async function getSubscription(id: string) {
  return toSub(await call<RawSub>("GET", `/v1/billing/subscriptions/${encodeURIComponent(id)}`));
}

/** Makes a subscription for the person (`customId` = their account id) and returns the PayPal page where they approve it. */
export async function createSubscription(customId: string, returnUrl: string, cancelUrl: string): Promise<{ id: string; approveUrl: string }> {
  const r = await call<RawSub>("POST", "/v1/billing/subscriptions", {
    plan_id: env().PAYPAL_PLAN_ID_MONTHLY,
    custom_id: customId,
    application_context: { brand_name: "MLM CRM", user_action: "SUBSCRIBE_NOW", shipping_preference: "NO_SHIPPING", return_url: returnUrl, cancel_url: cancelUrl },
  });
  const approveUrl = r.links?.find((l) => l.rel === "approve")?.href;
  if (!approveUrl) throw new ApiError(502, "paypal_error", "PayPal gave no approval link");
  return { id: r.id, approveUrl };
}

export async function cancelSubscription(id: string, reason: string): Promise<void> {
  await call("POST", `/v1/billing/subscriptions/${encodeURIComponent(id)}/cancel`, { reason });
}

/** Asks PayPal whether the webhook call is genuine (it checks the signature against our webhook id). */
export async function verifyWebhook(headers: Headers, event: unknown): Promise<boolean> {
  const webhookId = env().PAYPAL_WEBHOOK_ID;
  if (!webhookId) return false;
  const h = (n: string) => headers.get(n);
  const r = await call<{ verification_status?: string }>("POST", "/v1/notifications/verify-webhook-signature", {
    auth_algo: h("paypal-auth-algo"),
    cert_url: h("paypal-cert-url"),
    transmission_id: h("paypal-transmission-id"),
    transmission_sig: h("paypal-transmission-sig"),
    transmission_time: h("paypal-transmission-time"),
    webhook_id: webhookId,
    webhook_event: event,
  });
  return r.verification_status === "SUCCESS";
}
