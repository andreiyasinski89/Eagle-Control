import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://x",
    AUTH_SECRET: "x",
    PAID_PLANS: "false",
    PAYWALL_ENABLED: "false",
    PAID_PLANS_PREVIEW_EMAILS: "ann@x.io,bob@x.io,cat@x.io,dan@x.io,eve@x.io,fay@x.io,kid@x.io,gate@x.io,portal@x.io,boss@example.com",
    SUPERADMIN_EMAILS: "boss@example.com",
  });
});
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn() }));

import { createWorkspace } from "@/server/services/workspace";
import { joinByInvite, joinByReferral } from "@/server/services/signup";
import { accessOf, assertAccess, forgetAccess, initAccessForNewUser, isBlocked, paywallAppliesTo, redeemBonus } from "@/server/services/account-access";
import { accessActionSchema, adminAccessAction } from "@/server/services/admin-access";
import { planLaunch } from "@/server/services/access-launch";
import { isEnforcedFor } from "@/server/services/paid-plans";

let close: () => Promise<void>;
let raw: PrismaClient;
// Rows made by code carry the real clock, so every "now" below is far in the future.
const at = (d: number) => new Date(Date.UTC(2040, 0, 1) + d * 86_400_000);
const T0 = at(0);
const mk = async (email: string) => (await raw.user.create({ data: { email, createdAt: T0 } })).id;
const status = async (id: string, now: Date) => {
  forgetAccess(id);
  return (await accessOf(id, now)).status;
};

let boss: string;
beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
  boss = await mk("boss@example.com");
}, 120_000);
afterAll(async () => close?.());

describe("the paywall scope", () => {
  it("applies to the listed addresses while the flag is off, to everybody when it is on, never in the demo", async () => {
    expect(paywallAppliesTo("Ann@x.io")).toBe(true);
    expect(paywallAppliesTo("friend@x.io")).toBe(false);
    vi.resetModules();
    process.env.PAYWALL_ENABLED = "true";
    const fresh = await import("@/server/services/account-access");
    expect(fresh.paywallAppliesTo("friend@x.io")).toBe(true);
    process.env.PAYWALL_ENABLED = "false";
    vi.resetModules();
  });

  it("does not turn the old workspace rules on: nobody gets a Free plan", async () => {
    const ann = await mk("scope@x.io");
    const ws = await createWorkspace(ann, "W");
    expect(await isEnforcedFor(ws.id)).toBe(false);
  });
});

describe("registration", () => {
  it("gives a new account 7 days, then blocks it (all its data stays)", async () => {
    const ann = await mk("ann@x.io");
    await initAccessForNewUser(ann, T0);
    expect(await status(ann, T0)).toBe("trial");
    expect((await accessOf(ann, T0)).daysLeft).toBe(7);
    expect(await status(ann, at(6))).toBe("trial");
    expect(await status(ann, at(7))).toBe("blocked");
    forgetAccess(ann);
    expect(await isBlocked(ann, at(7))).toBe(true);
  });

  it("an account outside the listed addresses is never blocked, whatever its dates", async () => {
    const friend = await mk("friend@x.io");
    await raw.accountAccess.create({ data: { userId: friend, trialEndsAt: at(-30) } });
    forgetAccess(friend);
    expect(await isBlocked(friend, at(100))).toBe(false);
  });

  it("a person brought directly by the platform owner's invitation link is free for good", async () => {
    const code = (await raw.user.update({ where: { id: boss }, data: { inviteCode: "BOSSCODE1" } })).inviteCode!;
    const bob = await mk("bob@x.io");
    expect(await joinByInvite({ id: bob, email: "bob@x.io" }, code)).toEqual({ inviterId: boss });
    await initAccessForNewUser(bob, T0);
    expect(await status(bob, at(4000))).toBe("free_owner_invite");
    expect(await isBlocked(bob, at(4000))).toBe(false);
  });

  it("a person brought by the owner's CRM link (/r/) is free too", async () => {
    const ws = await createWorkspace(boss, "Boss");
    await raw.referralLink.create({ data: { code: "REFCODE01", userId: boss, workspaceId: ws.id } });
    const cat = await mk("cat@x.io");
    expect(await joinByReferral({ id: cat, email: "cat@x.io" }, "REFCODE01")).not.toBeNull();
    await initAccessForNewUser(cat, T0);
    expect(await status(cat, at(4000))).toBe("free_owner_invite");
  });

  it("a person invited by somebody else gets the normal 7 days, even when the inviter is in the owner's chain", async () => {
    const bob = (await raw.user.findUniqueOrThrow({ where: { email: "bob@x.io" } })).id;
    await raw.user.update({ where: { id: bob }, data: { inviteCode: "BOBCODE01" } });
    const dan = await mk("dan@x.io");
    expect(await joinByInvite({ id: dan, email: "dan@x.io" }, "BOBCODE01")).toEqual({ inviterId: bob });
    await initAccessForNewUser(dan, T0);
    expect(await status(dan, T0)).toBe("trial");
    expect(await status(dan, at(8))).toBe("blocked");
  });

  it("the owner and the clients of the portal are never blocked", async () => {
    forgetAccess(boss);
    expect(await isBlocked(boss, at(9000))).toBe(false);
    const portal = await mk("portal@x.io");
    const ws = await createWorkspace(boss, "Portal host");
    await raw.membership.create({ data: { userId: portal, workspaceId: ws.id, role: "CLIENT" } });
    forgetAccess(portal);
    expect(await isBlocked(portal, at(9000))).toBe(false);
  });
});

describe("the gate", () => {
  it("answers 402 subscription_required for an account whose time is over, and lets it back in the moment it is extended", async () => {
    const id = await mk("gate@x.io");
    await raw.accountAccess.create({ data: { userId: id, trialEndsAt: new Date("2020-01-01T00:00:00Z") } });
    forgetAccess(id);
    await expect(assertAccess(id)).rejects.toMatchObject({ status: 402, code: "subscription_required" });
    await adminAccessAction(boss, id, { action: "extend", until: at(2000) });
    await expect(assertAccess(id)).resolves.toBeUndefined();
  });
});

describe("the owner's actions", () => {
  it("makes access free for good or until a day, with a reason, and takes it away; every act is logged", async () => {
    const eve = await mk("eve@x.io");
    await initAccessForNewUser(eve, T0);
    expect(accessActionSchema.safeParse({ action: "free", note: "" }).success).toBe(false);
    const now = at(10); // blocked: the trial ended on day 7
    expect(await status(eve, now)).toBe("blocked");
    await adminAccessAction(boss, eve, { action: "free", until: at(40), note: "friend of the team" }, now);
    expect(await status(eve, now)).toBe("free_admin");
    expect(await status(eve, at(41))).toBe("blocked");
    await adminAccessAction(boss, eve, { action: "free", until: null, note: "for good" }, now);
    expect(await status(eve, at(5000))).toBe("free_admin");
    await adminAccessAction(boss, eve, { action: "unfree" }, now);
    expect(await status(eve, now)).toBe("blocked");
    await adminAccessAction(boss, eve, { action: "extend", until: at(20) }, now);
    expect(await status(eve, at(19))).toBe("trial");
    expect(await raw.adminLog.count({ where: { targetUserId: eve, action: { startsWith: "access." } } })).toBe(4);
  });

  it("refuses a past date, the platform owner as a target, and anybody but the owner", async () => {
    const eve = (await raw.user.findUniqueOrThrow({ where: { email: "eve@x.io" } })).id;
    await expect(adminAccessAction(boss, eve, { action: "extend", until: at(-5) }, at(10))).rejects.toMatchObject({ code: "past_date" });
    await expect(adminAccessAction(boss, boss, { action: "unfree" }, at(10))).rejects.toMatchObject({ code: "owner_exempt" });
    await expect(adminAccessAction(eve, eve, { action: "free", note: "myself" }, at(10))).rejects.toMatchObject({ status: 404 });
  });
});

describe("bonus points", () => {
  it("3 points make a month, counted after the trial; not enough points spend nothing", async () => {
    const fay = await mk("fay@x.io");
    await initAccessForNewUser(fay, T0);
    await raw.bonusPoint.create({ data: { userId: fay, points: 2, reason: "invite" } });
    await expect(redeemBonus(fay, { months: 1 }, T0)).rejects.toMatchObject({ code: "not_enough_points" });
    await raw.bonusPoint.create({ data: { userId: fay, points: 4, reason: "invite" } });
    const r = await redeemBonus(fay, { months: 2 }, T0);
    expect(r.points).toBe(0);
    expect(r.bonusUntil.getTime()).toBe(at(7 + 60).getTime());
    expect(await status(fay, at(8))).toBe("bonus");
    expect(await status(fay, at(67))).toBe("blocked");
  });

  it("two presses at once cannot spend the same points twice", async () => {
    const kid = await mk("kid@x.io");
    await initAccessForNewUser(kid, T0);
    await raw.bonusPoint.create({ data: { userId: kid, points: 3, reason: "invite" } });
    const r = await Promise.allSettled([redeemBonus(kid, { months: 1 }, T0), redeemBonus(kid, { months: 1 }, T0)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await raw.bonusPoint.aggregate({ where: { userId: kid }, _sum: { points: true } })).toMatchObject({ _sum: { points: 0 } });
  });

  it("is refused to somebody whose access is free anyway", async () => {
    const bob = (await raw.user.findUniqueOrThrow({ where: { email: "bob@x.io" } })).id;
    await expect(redeemBonus(bob, { months: 1 }, T0)).rejects.toMatchObject({ code: "access_free" });
  });
});

describe("the launch list", () => {
  it("says who is free, who gets 7 days and who is out of the model, and writes only with apply", async () => {
    const dry = await planLaunch(T0, false);
    const kind = (e: string) => dry.rows.find((r) => r.email === e)?.kind;
    expect(kind("friend@x.io")).toBe("already"); // got its row above
    const old = await mk("old@x.io");
    const old2 = await mk("old2@x.io");
    await raw.user.update({ where: { id: old2 }, data: { teamAccess: "ON" } });
    const kept = await planLaunch(T0, false);
    expect(kept.rows.find((r) => r.id === old)?.kind).toBe("trial");
    expect(kept.rows.find((r) => r.id === old2)?.kind).toBe("free_admin");
    expect(kept.rows.find((r) => r.email === "boss@example.com")?.kind).toBe("exempt");
    expect(await raw.accountAccess.count({ where: { userId: { in: [old, old2] } } })).toBe(0);
    await planLaunch(T0, true);
    expect(await status(old, T0)).toBe("trial");
    expect(await status(old2, at(5000))).toBe("free_admin");
  });
});
