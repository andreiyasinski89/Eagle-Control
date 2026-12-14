import { describe, expect, it } from "vitest";
import { accessSource, accessStatus, daysLeft, extendBonus, graceEnd, trialEnd, trialReminderStage, type AccessFields } from "@/modules/access/status";

// A day far in the future: rows made by code carry the real clock, this one does not.
const NOW = new Date("2031-03-10T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const none: AccessFields = { trialEndsAt: null, freeKind: null, freeUntil: null, paidUntil: null, graceUntil: null, bonusUntil: null };
const of = (over: Partial<AccessFields>): AccessFields => ({ ...none, ...over });

describe("accessStatus", () => {
  it("is blocked for an account with nothing running (and for one that has no row)", () => {
    expect(accessStatus(none, NOW)).toEqual({ status: "blocked", until: null, hasAccess: false });
    expect(accessStatus(null, NOW).hasAccess).toBe(false);
  });

  it("runs the 7-day trial, then blocks the moment it ends", () => {
    const end = trialEnd(NOW);
    expect(end.getTime() - NOW.getTime()).toBe(7 * 86_400_000);
    expect(accessStatus(of({ trialEndsAt: end }), NOW)).toEqual({ status: "trial", until: end, hasAccess: true });
    expect(accessStatus(of({ trialEndsAt: end }), end).status).toBe("blocked");
  });

  it("gives free access by hand, for good or until a day, and drops it when the day has passed", () => {
    expect(accessStatus(of({ freeKind: "ADMIN" }), NOW)).toEqual({ status: "free_admin", until: null, hasAccess: true });
    expect(accessStatus(of({ freeKind: "ADMIN", freeUntil: day(5) }), NOW).status).toBe("free_admin");
    expect(accessStatus(of({ freeKind: "ADMIN", freeUntil: day(-1) }), NOW).status).toBe("blocked");
  });

  it("gives the platform owner's invitees free access that never ends", () => {
    expect(accessStatus(of({ freeKind: "OWNER_INVITE" }), day(4000))).toEqual({ status: "free_owner_invite", until: null, hasAccess: true });
  });

  it("keeps a paid period, also after the subscription was cancelled, until the period ends", () => {
    expect(accessStatus(of({ paidUntil: day(12) }), NOW)).toEqual({ status: "active", until: day(12), hasAccess: true });
    expect(accessStatus(of({ paidUntil: day(12) }), day(12)).status).toBe("blocked");
  });

  it("keeps access for the grace days after a failed payment, then blocks", () => {
    const g = graceEnd(NOW);
    expect(g.getTime() - NOW.getTime()).toBe(3 * 86_400_000);
    expect(accessStatus(of({ paidUntil: day(-1), graceUntil: g }), NOW).status).toBe("grace");
    expect(accessStatus(of({ paidUntil: day(-1), graceUntil: g }), day(3)).status).toBe("blocked");
  });

  it("puts the sources in order: by hand, owner's invitee, paid, trial, bonus, grace", () => {
    const all = of({ freeKind: "ADMIN", paidUntil: day(10), trialEndsAt: day(5), bonusUntil: day(40), graceUntil: day(2) });
    expect(accessStatus(all, NOW).status).toBe("free_admin");
    expect(accessStatus({ ...all, freeKind: null }, NOW).status).toBe("active");
    expect(accessStatus({ ...all, freeKind: null, paidUntil: null }, NOW).status).toBe("trial");
    expect(accessStatus({ ...all, freeKind: null, paidUntil: null, trialEndsAt: null }, NOW).status).toBe("bonus");
    expect(accessStatus({ ...all, freeKind: null, paidUntil: null, trialEndsAt: null, bonusUntil: null }, NOW).status).toBe("grace");
  });

  it("names where the access comes from", () => {
    expect(accessSource("trial")).toBe("trial");
    expect(accessSource("active")).toBe("subscription");
    expect(accessSource("free_owner_invite")).toBe("owner_invite");
    expect(accessSource("free_admin")).toBe("admin");
    expect(accessSource("blocked")).toBe("none");
  });
});

describe("bonus months and days", () => {
  it("counts days left, a started day counts, never below zero", () => {
    expect(daysLeft(day(3), NOW)).toBe(3);
    expect(daysLeft(new Date(NOW.getTime() + 3_600_000), NOW)).toBe(1);
    expect(daysLeft(day(-2), NOW)).toBe(0);
    expect(daysLeft(null, NOW)).toBe(0);
  });

  it("adds bonus months after the paid period, the trial or the bonus already bought, whichever is last", () => {
    expect(extendBonus(none, 2, NOW)).toEqual(day(60));
    expect(extendBonus(of({ paidUntil: day(10) }), 1, NOW)).toEqual(day(40));
    expect(extendBonus(of({ trialEndsAt: day(4), paidUntil: null }), 1, NOW)).toEqual(day(34));
    expect(extendBonus(of({ paidUntil: day(10), bonusUntil: day(50) }), 1, NOW)).toEqual(day(80));
    expect(extendBonus(of({ paidUntil: day(-9) }), 1, NOW)).toEqual(day(30));
  });
});

describe("trialReminderStage", () => {
  const ends = new Date("2031-03-20T15:30:00.000Z");
  const at = (iso: string) => new Date(iso);
  it("says 3 from three calendar days before, 1 from the day before, 0 on the last day, in order", () => {
    expect(trialReminderStage(ends, at("2031-03-16T08:00:00.000Z"))).toBeNull(); // 4 days
    expect(trialReminderStage(ends, at("2031-03-17T08:00:00.000Z"))).toBe("3");
    expect(trialReminderStage(ends, at("2031-03-18T08:00:00.000Z"))).toBe("3");
    expect(trialReminderStage(ends, at("2031-03-19T08:00:00.000Z"))).toBe("1");
    expect(trialReminderStage(ends, at("2031-03-20T08:00:00.000Z"))).toBe("0");
  });
  it("says nothing once the trial is over, or when there is none", () => {
    expect(trialReminderStage(ends, ends)).toBeNull();
    expect(trialReminderStage(null, NOW)).toBeNull();
  });
});
