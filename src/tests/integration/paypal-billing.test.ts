import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x", PAID_PLANS: "false", PAYWALL_ENABLED: "true", SUPERADMIN_EMAILS: "boss@example.com", PAYPAL_CLIENT_ID: "id", PAYPAL_CLIENT_SECRET: "s", PAYPAL_PLAN_ID_MONTHLY: "P-1" });
});
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn() }));
const pp = vi.hoisted(() => ({
  sub: { id: "I-1", status: "ACTIVE", nextBillingTime: null as Date | null, lastPaymentTime: null as Date | null, customId: null as string | null },
  cancelled: [] as string[],
}));
vi.mock("@/server/integrations/paypal", () => ({
  paypalConfigured: () => true,
  getSubscription: vi.fn(async () => ({ ...pp.sub })),
  createSubscription: vi.fn(async (customId: string) => ({ id: `I-${customId}`, approveUrl: `https://paypal.test/approve?c=${customId}` })),
  cancelSubscription: vi.fn(async (id: string) => void pp.cancelled.push(id)),
  verifyWebhook: vi.fn(async () => true),
}));

import { accessOf, forgetAccess } from "@/server/services/account-access";
import { cancelMine, handlePaypalEvent, paymentsOf, startSubscription, syncStaleSubscriptions, syncUser } from "@/server/services/paypal-billing";

let close: () => Promise<void>;
let raw: PrismaClient;
const at = (d: number) => new Date(Date.UTC(2040, 0, 1) + d * 86_400_000);
let n = 0;
const mk = async () => (await raw.user.create({ data: { email: `u${++n}@x.io`, createdAt: at(0), access: { create: { trialEndsAt: at(7) } } } })).id;
const status = async (id: string, now: Date) => (forgetAccess(id), (await accessOf(id, now)).status);
const ev = (id: string, type: string, resource: Record<string, unknown>) => ({ id, event_type: type, resource });

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
}, 120_000);
afterAll(async () => close?.());
beforeEach(() => {
  pp.sub = { id: "I-1", status: "ACTIVE", nextBillingTime: null, lastPaymentTime: null, customId: null };
  pp.cancelled = [];
});

describe("a PayPal subscription", () => {
  it("is started for the person, but pays nothing until PayPal says ACTIVE", async () => {
    const u = await mk();
    const r = await startSubscription(u, "https://app.test", at(10));
    expect(r.url).toContain(u);
    expect(await status(u, at(10))).toBe("blocked"); // the 7 days from registration (day 0) are over
    const row = await raw.accountAccess.findUniqueOrThrow({ where: { userId: u } });
    expect(row).toMatchObject({ paypalSubscriptionId: `I-${u}`, paypalStatus: "APPROVAL_PENDING" });
  });

  it("an ACTIVE event gives access until the next charge; a repeated event changes nothing; the payment is kept once", async () => {
    const u = await mk();
    await startSubscription(u, "https://app.test", at(10));
    pp.sub = { ...pp.sub, id: `I-${u}`, customId: u, nextBillingTime: at(40), lastPaymentTime: at(10) };
    expect(await handlePaypalEvent(ev("E1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: `I-${u}` }), at(10))).toBe("active");
    expect(await status(u, at(40))).toBe("active");
    expect(await status(u, at(42))).toBe("blocked");
    expect(await handlePaypalEvent(ev("E1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: `I-${u}` }), at(10))).toBe("duplicate");
    const sale = ev("E2", "PAYMENT.SALE.COMPLETED", { id: "SALE1", billing_agreement_id: `I-${u}`, amount: { total: "10.00", currency: "USD" }, create_time: at(10).toISOString() });
    await handlePaypalEvent(sale, at(10));
    await handlePaypalEvent({ ...sale, id: "E3" }, at(10)); // the same sale delivered under another event id
    expect(await paymentsOf(u)).toEqual([{ id: "SALE1", amount: "10.00", currency: "USD", paidAt: at(10) }]);
  });

  it("a failed payment gives 3 grace days, then blocks; the next successful charge brings access back", async () => {
    const u = await mk();
    await startSubscription(u, "https://app.test", at(10));
    pp.sub = { ...pp.sub, id: `I-${u}`, customId: u, nextBillingTime: at(40), lastPaymentTime: at(10) };
    await handlePaypalEvent(ev("F1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: `I-${u}` }), at(10));
    pp.sub = { ...pp.sub, status: "ACTIVE", nextBillingTime: at(41) };
    await handlePaypalEvent(ev("F2", "BILLING.SUBSCRIPTION.PAYMENT.FAILED", { id: `I-${u}` }), at(41));
    // the paid time ran out at day 41 (40 + a day of slack); grace runs from the failure to day 44
    expect(await status(u, at(43))).toBe("grace");
    expect(await status(u, at(44))).toBe("blocked");
    pp.sub = { ...pp.sub, nextBillingTime: at(71), lastPaymentTime: at(44) };
    await handlePaypalEvent(ev("F3", "PAYMENT.SALE.COMPLETED", { id: "SALE2", billing_agreement_id: `I-${u}`, amount: { total: "10.00" } }), at(44));
    expect(await status(u, at(45))).toBe("active");
  });

  it("cancelling keeps access until the paid period ends", async () => {
    const u = await mk();
    await startSubscription(u, "https://app.test", at(10));
    pp.sub = { ...pp.sub, id: `I-${u}`, customId: u, nextBillingTime: at(40), lastPaymentTime: at(10) };
    await handlePaypalEvent(ev("C1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: `I-${u}` }), at(10));
    pp.sub = { ...pp.sub, status: "CANCELLED", nextBillingTime: null };
    await cancelMine(u, at(15));
    expect(pp.cancelled).toEqual([`I-${u}`]);
    expect(await status(u, at(30))).toBe("active");
    expect((await accessOf(u, at(30))).row?.cancelAtPeriodEnd).toBe(true);
    expect(await status(u, at(45))).toBe("blocked");
    await expect(cancelMine(u, at(46))).rejects.toMatchObject({ code: "no_subscription" });
  });

  it("an event for a subscription nobody knows is ignored and kept as handled; the owner is never touched", async () => {
    pp.sub = { ...pp.sub, id: "I-9", customId: "nobody" };
    expect(await handlePaypalEvent(ev("G1", "BILLING.SUBSCRIPTION.ACTIVATED", { id: "I-9" }), at(10))).toBe("unknown_account");
    const boss = await raw.user.create({ data: { email: "boss@example.com" } });
    pp.sub = { ...pp.sub, customId: boss.id };
    expect(await handlePaypalEvent(ev("G2", "BILLING.SUBSCRIPTION.ACTIVATED", { id: "I-9" }), at(10))).toBe("unknown_account");
  });

  it("a subscription that belongs to another account is not applied by sync, and the daily check reads stale ones", async () => {
    const u = await mk();
    await startSubscription(u, "https://app.test", at(10));
    pp.sub = { ...pp.sub, id: `I-${u}`, customId: "someone-else" };
    await expect(syncUser(u, at(10))).rejects.toMatchObject({ code: "foreign_subscription" });
    pp.sub = { ...pp.sub, id: `I-${u}`, customId: u, nextBillingTime: at(60) };
    const r = await syncStaleSubscriptions(at(10));
    expect(r.checked).toBeGreaterThanOrEqual(1);
    expect(await status(u, at(50))).toBe("active");
  });

  it("is refused to somebody whose access is free", async () => {
    const u = await mk();
    await raw.accountAccess.update({ where: { userId: u }, data: { freeKind: "OWNER_INVITE" } });
    await expect(startSubscription(u, "https://app.test", at(10))).rejects.toMatchObject({ code: "access_free" });
  });
});
