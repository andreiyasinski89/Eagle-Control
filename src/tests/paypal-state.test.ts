import { describe, expect, it } from "vitest";
import { applyPaymentFailed, applyPaypalSub, PAYPAL_SLACK_DAYS, type PaypalState } from "@/modules/access/paypal";

const NOW = new Date("2040-03-10T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const none: PaypalState = { paypalSubscriptionId: null, paypalStatus: null, paidUntil: null, cancelAtPeriodEnd: false, graceUntil: null };
const sub = (status: string, over: Partial<{ next: Date | null; last: Date | null }> = {}) => ({ id: "I-1", status, nextBillingTime: over.next ?? null, lastPaymentTime: over.last ?? null });

describe("applyPaypalSub", () => {
  it("ACTIVE: paid until the next charge date plus a day of slack, grace cleared", () => {
    const r = applyPaypalSub({ ...none, graceUntil: day(1) }, sub("ACTIVE", { next: day(30) }), NOW);
    expect(r.paidUntil).toEqual(day(30 + PAYPAL_SLACK_DAYS));
    expect(r).toMatchObject({ paypalSubscriptionId: "I-1", paypalStatus: "ACTIVE", cancelAtPeriodEnd: false, graceUntil: null });
  });
  it("never moves the paid time back (a late or repeated event)", () => {
    expect(applyPaypalSub({ ...none, paidUntil: day(60) }, sub("ACTIVE", { next: day(30) }), NOW).paidUntil).toEqual(day(60));
  });
  it("SUSPENDED: 3 grace days, not renewed by the next event", () => {
    const a = applyPaypalSub(none, sub("SUSPENDED"), NOW);
    expect(a.graceUntil).toEqual(day(3));
    expect(applyPaypalSub(a, sub("SUSPENDED"), day(1)).graceUntil).toEqual(day(3));
  });
  it("CANCELLED and EXPIRED: what was paid stays, nothing renews", () => {
    const r = applyPaypalSub({ ...none, paidUntil: day(12), paypalStatus: "ACTIVE" }, sub("CANCELLED", { last: day(-18) }), NOW);
    expect(r).toMatchObject({ paidUntil: day(12), cancelAtPeriodEnd: true });
    expect(applyPaypalSub(none, sub("EXPIRED", { last: day(-10) }), NOW).paidUntil).toEqual(day(20));
  });
  it("a subscription not yet approved changes nothing", () => {
    expect(applyPaypalSub(none, sub("APPROVAL_PENDING"), NOW)).toEqual({ ...none, paypalStatus: null });
  });
  it("a failed payment starts the 3 grace days once", () => {
    const a = applyPaymentFailed(none, NOW);
    expect(a.graceUntil).toEqual(day(3));
    expect(applyPaymentFailed(a, day(1)).graceUntil).toEqual(day(3));
  });
});
