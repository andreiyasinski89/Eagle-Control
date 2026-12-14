import { graceEnd } from "./status";

/** How long after the date PayPal says the next charge is due access keeps running (a charge can be a few hours late). */
export const PAYPAL_SLACK_DAYS = 1;
const DAY = 86_400_000;

/** What of a PayPal subscription the access cares about. */
export interface PaypalSub {
  id: string;
  status: string; // APPROVAL_PENDING | APPROVED | ACTIVE | SUSPENDED | CANCELLED | EXPIRED
  nextBillingTime: Date | null;
  lastPaymentTime: Date | null;
}

export interface PaypalState {
  paypalSubscriptionId: string | null;
  paypalStatus: string | null;
  paidUntil: Date | null;
  cancelAtPeriodEnd: boolean;
  graceUntil: Date | null;
}

const max = (a: Date | null, b: Date | null) => (a && b ? (a > b ? a : b) : (a ?? b));

/**
 * The stored PayPal state after PayPal reports the subscription as `sub`. Access follows PayPal's own word, never the browser:
 *  - ACTIVE: paid until the next charge date (plus a day of slack); a payment made clears the grace days.
 *  - SUSPENDED (PayPal stopped it after failed payments): 3 grace days from the first time we see it, then blocked.
 *  - CANCELLED / EXPIRED: the paid period already bought stays until its end; nothing renews.
 *  - not yet approved: nothing changes (the person has not paid).
 * Never moves `paidUntil` back, so a late or repeated event cannot take away time already paid.
 */
export function applyPaypalSub(cur: PaypalState, sub: PaypalSub, now: Date): PaypalState {
  const base = { ...cur, paypalSubscriptionId: sub.id, paypalStatus: sub.status };
  switch (sub.status) {
    case "ACTIVE": {
      const until = sub.nextBillingTime ? new Date(sub.nextBillingTime.getTime() + PAYPAL_SLACK_DAYS * DAY) : sub.lastPaymentTime ? new Date(sub.lastPaymentTime.getTime() + (30 + PAYPAL_SLACK_DAYS) * DAY) : null;
      return { ...base, paidUntil: max(cur.paidUntil, until), cancelAtPeriodEnd: false, graceUntil: null };
    }
    case "SUSPENDED":
      return { ...base, graceUntil: cur.graceUntil && cur.graceUntil > now ? cur.graceUntil : graceEnd(now), cancelAtPeriodEnd: false };
    case "CANCELLED":
    case "EXPIRED": {
      const bought = sub.lastPaymentTime ? new Date(sub.lastPaymentTime.getTime() + 30 * DAY) : null;
      return { ...base, paidUntil: max(cur.paidUntil, bought), cancelAtPeriodEnd: true, graceUntil: null };
    }
    default:
      return { ...base, paypalSubscriptionId: cur.paypalSubscriptionId, paypalStatus: cur.paypalStatus };
  }
}

/** A failed payment: 3 grace days from now, unless some are already running. */
export function applyPaymentFailed(cur: PaypalState, now: Date): PaypalState {
  return { ...cur, graceUntil: cur.graceUntil && cur.graceUntil > now ? cur.graceUntil : graceEnd(now) };
}
