import { env } from "@/lib/env";
import { db } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { applyPaymentFailed, applyPaypalSub, type PaypalState, type PaypalSub } from "@/modules/access/paypal";
import { accessStatus } from "@/modules/access/status";
import { cancelSubscription, createSubscription, getSubscription, paypalConfigured } from "@/server/integrations/paypal";
import { ensureAccess, forgetAccess, isOwnerEmail, accessOf } from "./account-access";
import { noticeAccess } from "./access-notices";

const stateOf = (r: { paypalSubscriptionId: string | null; paypalStatus: string | null; paidUntil: Date | null; cancelAtPeriodEnd: boolean; graceUntil: Date | null }): PaypalState => ({
  paypalSubscriptionId: r.paypalSubscriptionId,
  paypalStatus: r.paypalStatus,
  paidUntil: r.paidUntil,
  cancelAtPeriodEnd: r.cancelAtPeriodEnd,
  graceUntil: r.graceUntil,
});

async function save(userId: string, s: PaypalState, now: Date) {
  await db.accountAccess.update({ where: { userId }, data: { ...s, lastEventAt: now } });
  forgetAccess(userId);
}

/** Starts a subscription: returns the PayPal page where the person approves it. Access changes only when PayPal then says so. */
export async function startSubscription(userId: string, origin: string, now = new Date()) {
  if (!paypalConfigured()) throw new ApiError(503, "paypal_not_configured", "Online payment is not set up yet");
  const a = await accessOf(userId, now);
  if (a.exempt || !a.applies) throw new ApiError(409, "nothing_to_pay", "Payment is not needed for this account");
  if (a.status === "free_admin" || a.status === "free_owner_invite") throw new ApiError(409, "access_free", "Your access is free");
  const row = await ensureAccess(userId, now);
  if (row.paypalSubscriptionId && row.paypalStatus === "ACTIVE" && !row.cancelAtPeriodEnd) throw new ApiError(409, "already_subscribed", "The subscription is already active");
  const sub = await createSubscription(userId, `${origin}/subscription?paypal=return`, `${origin}/subscription?paypal=cancel`);
  // Remembered so the return page and the webhook find it; the subscription is not paid until PayPal says ACTIVE.
  await db.accountAccess.update({ where: { userId }, data: { paypalSubscriptionId: sub.id, paypalStatus: "APPROVAL_PENDING", cancelAtPeriodEnd: false } });
  return { url: sub.approveUrl };
}

/** Cancels at PayPal; the paid period stays until its end (PayPal's own answer then arrives and is applied). */
export async function cancelMine(userId: string, now = new Date()) {
  const row = await db.accountAccess.findUnique({ where: { userId } });
  if (!row?.paypalSubscriptionId || row.cancelAtPeriodEnd) throw new ApiError(409, "no_subscription", "There is no active subscription");
  await cancelSubscription(row.paypalSubscriptionId, "Cancelled by the customer");
  await syncUser(userId, now);
}

/** Reads the subscription from PayPal and applies it (the return page, the admin's button and the daily check use this). */
export async function syncUser(userId: string, now = new Date()) {
  const row = await db.accountAccess.findUnique({ where: { userId } });
  if (!row?.paypalSubscriptionId) return { synced: false as const };
  const sub = await getSubscription(row.paypalSubscriptionId);
  if (sub.customId && sub.customId !== userId) throw new ApiError(409, "foreign_subscription", "This subscription belongs to another account");
  await save(userId, applyPaypalSub(stateOf(row), sub, now), now);
  return { synced: true as const, status: sub.status };
}

interface PaypalEvent {
  id: string;
  event_type: string;
  resource?: { id?: string; billing_agreement_id?: string; custom_id?: string; amount?: { total?: string; currency?: string }; create_time?: string };
}

/** The account a subscription belongs to: its `custom_id` (our account id), checked against what PayPal has. */
async function userOfSub(subId: string, sub: PaypalSub & { customId: string | null }) {
  const byId = await db.accountAccess.findUnique({ where: { paypalSubscriptionId: subId }, select: { userId: true } });
  return byId?.userId ?? sub.customId ?? null;
}

/**
 * One verified webhook event. Idempotent by the event id; the state always comes from PayPal's own record of the subscription (so a late or
 * out-of-order event cannot set an old state), and a failed payment starts the 3 grace days. If this throws, the event id is not kept, so PayPal's retry runs again.
 */
export async function handlePaypalEvent(ev: PaypalEvent, now = new Date()): Promise<string> {
  if (await db.paypalEvent.findUnique({ where: { id: ev.id } })) return "duplicate";
  const r = ev.resource ?? {};
  const subId = ev.event_type.startsWith("PAYMENT.SALE") ? r.billing_agreement_id : r.id;
  let result = "ignored";
  if (subId && (ev.event_type.startsWith("BILLING.SUBSCRIPTION.") || ev.event_type.startsWith("PAYMENT.SALE"))) {
    const sub = await getSubscription(subId);
    const userId = await userOfSub(subId, sub);
    const user = userId ? await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true } }) : null;
    if (!user || isOwnerEmail(user.email)) result = "unknown_account";
    else {
      const row = await ensureAccess(user.id, now);
      // A subscription that is not the one we started for this account (an old one) does not move the access.
      if (row.paypalSubscriptionId && row.paypalSubscriptionId !== subId && row.paypalStatus !== "CANCELLED" && row.paypalStatus !== "EXPIRED") result = "other_subscription";
      else {
        let st = applyPaypalSub(stateOf(row), sub, now);
        if (ev.event_type === "BILLING.SUBSCRIPTION.PAYMENT.FAILED") st = applyPaymentFailed(st, now);
        let newPayment = false;
        if (ev.event_type === "PAYMENT.SALE.COMPLETED" && r.id && r.amount?.total) {
          newPayment = !(await db.paypalPayment.findUnique({ where: { saleId: r.id }, select: { saleId: true } }));
          await db.paypalPayment.upsert({ where: { saleId: r.id }, update: {}, create: { saleId: r.id, userId: user.id, subscriptionId: subId, amount: r.amount.total, currency: r.amount.currency ?? "USD", paidAt: r.create_time ? new Date(r.create_time) : now } });
        }
        await save(user.id, st, now);
        result = accessStatus({ ...row, ...st }, now).status;
        // The person is told once per event (the key holds the sale, the event or the subscription).
        if (newPayment && st.paidUntil) await noticeAccess(user.id, "accessPaid", st.paidUntil, `access:paid:${r.id}`);
        if (ev.event_type === "BILLING.SUBSCRIPTION.PAYMENT.FAILED" && st.graceUntil) await noticeAccess(user.id, "accessFailed", st.graceUntil, `access:failed:${ev.id}`);
        if (ev.event_type === "BILLING.SUBSCRIPTION.CANCELLED" && st.paidUntil) await noticeAccess(user.id, "accessCancelled", st.paidUntil, `access:cancelled:${subId}`);
      }
    }
  }
  await db.paypalEvent.create({ data: { id: ev.id, type: ev.event_type } }).catch(() => undefined);
  return result;
}

/** The payments of a person, newest first, for the history on the subscription screen. */
export async function paymentsOf(userId: string) {
  return (await db.paypalPayment.findMany({ where: { userId }, orderBy: { paidAt: "desc" }, take: 24 })).map((p) => ({ id: p.saleId, amount: p.amount, currency: p.currency, paidAt: p.paidAt }));
}

/** The daily check: subscriptions that have heard nothing for two days are read from PayPal, so a lost webhook does not leave access wrong for long. */
export async function syncStaleSubscriptions(now = new Date()) {
  if (!paypalConfigured()) return { checked: 0, failed: 0 };
  const stale = await db.accountAccess.findMany({ where: { paypalSubscriptionId: { not: null }, paypalStatus: { in: ["ACTIVE", "SUSPENDED", "APPROVAL_PENDING", "APPROVED"] }, OR: [{ lastEventAt: null }, { lastEventAt: { lt: new Date(now.getTime() - 2 * 86_400_000) } }] }, select: { userId: true }, take: 200 });
  let failed = 0;
  for (const s of stale) await syncUser(s.userId, now).catch(() => void failed++);
  return { checked: stale.length, failed };
}

export const paypalMode = () => env().PAYPAL_ENV;
