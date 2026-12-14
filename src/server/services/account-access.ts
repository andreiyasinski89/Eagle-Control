import type { AccountAccess } from "@prisma/client";
import { z } from "zod";
import { env } from "@/lib/env";
import { db } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { accessSource, accessStatus, daysLeft, extendBonus, POINTS_PER_MONTH, trialEnd, type AccessStatus } from "@/modules/access/status";
import { previewEmails } from "./paid-plans";
import { teamRoots } from "./team-access";

const DAY = 86_400_000;
const lower = (s: string) => s.trim().toLowerCase();

/** Whether the paid model (trial, subscription, blocking) applies to this address: to everybody when PAYWALL_ENABLED, else only to the preview addresses. Never in the demo. */
export function paywallAppliesTo(email: string): boolean {
  if (env().DEMO_MODE) return false;
  if (env().PAYWALL_ENABLED) return true;
  return previewEmails().includes(lower(email));
}

/** Whether the paid model can apply to anybody at all. When it cannot, nobody is ever blocked and the gate costs no query. */
export const paywallPossible = (): boolean => !env().DEMO_MODE && (env().PAYWALL_ENABLED || previewEmails().length > 0);

export const isOwnerEmail = (email: string): boolean => teamRoots().includes(lower(email));

export interface AccessState {
  /** The paid model applies to this account (flag on, or a preview address). When false nothing is ever blocked. */
  applies: boolean;
  /** The platform owner and the clients of the portal never pay and are never blocked. */
  exempt: boolean;
  status: AccessStatus;
  source: ReturnType<typeof accessSource>;
  until: Date | null;
  daysLeft: number;
  hasAccess: boolean;
  /** What the gate does: refuses everything but the subscription screen. */
  blocked: boolean;
  row: AccountAccess | null;
}

/** The trial of an account that has none yet: seven days from registration when that was lately, otherwise from now (an older account is not cut off at once). */
const trialFor = (createdAt: Date, now: Date): Date => trialEnd(createdAt.getTime() > now.getTime() - 7 * DAY ? createdAt : now);

/** The access row of a person, made when there is none (with the trial). Two requests at once make it once. */
export async function ensureAccess(userId: string, now = new Date()): Promise<AccountAccess> {
  const have = await db.accountAccess.findUnique({ where: { userId } });
  if (have) return have;
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true } });
  try {
    return await db.accountAccess.create({ data: { userId, trialEndsAt: trialFor(u.createdAt, now) } });
  } catch {
    return db.accountAccess.findUniqueOrThrow({ where: { userId } });
  }
}

/** Everything known about a person's access now. Makes the access row when the paid model applies and there is none yet. */
export async function accessOf(userId: string, now = new Date()): Promise<AccessState> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true, createdAt: true, access: true, memberships: { select: { role: true } } } });
  if (!u) return { applies: false, exempt: true, status: "blocked", source: "none", until: null, daysLeft: 0, hasAccess: false, blocked: false, row: null };
  const applies = paywallAppliesTo(u.email);
  const clientOnly = u.memberships.length > 0 && u.memberships.every((m) => m.role === "CLIENT");
  const exempt = isOwnerEmail(u.email) || clientOnly;
  let row = u.access;
  if (!row && applies && !exempt) row = await ensureAccess(userId, now);
  const r = accessStatus(row, now);
  return { applies, exempt, status: r.status, source: accessSource(r.status), until: r.until, daysLeft: daysLeft(r.until, now), hasAccess: r.hasAccess, blocked: applies && !exempt && !r.hasAccess, row };
}

// ── the gate ───────────────────────────────────────────────────────────────

const CACHE_MS = 30_000;
const gate = new Map<string, { at: number; blocked: boolean }>();

/** Forget what the gate remembers about a person: call it after anything that changes their access. */
export function forgetAccess(userId: string): void {
  gate.delete(userId);
}

/** Whether the gate closes for this person. Asked on every request, so the answer is kept for half a minute. */
export async function isBlocked(userId: string, now = new Date()): Promise<boolean> {
  if (!paywallPossible()) return false;
  const hit = gate.get(userId);
  if (hit && now.getTime() - hit.at < CACHE_MS) return hit.blocked;
  const blocked = (await accessOf(userId, now)).blocked;
  if (gate.size > 5000) gate.clear();
  gate.set(userId, { at: now.getTime(), blocked });
  return blocked;
}

/** Refuses with 402 "subscription_required" when the person has no access. The screens turn it into the subscription page. */
export async function assertAccess(userId: string): Promise<void> {
  if (await isBlocked(userId)) throw new ApiError(402, "subscription_required", "Your access is not active. Open the subscription page.");
}

// ── how accounts get their access ──────────────────────────────────────────

/**
 * A new account: it gets its row (the 7-day trial from now), and is marked as the platform owner's invitee when it came through the owner's
 * own link. Called when the account is made, after the invitation was applied.
 */
export async function initAccessForNewUser(userId: string, now = new Date()): Promise<void> {
  await ensureAccess(userId, now);
  await markOwnerInvited(userId);
}

/**
 * Free access for good when the person's inviter is the platform owner himself (either of his links, directly). Not when somebody else
 * invited them, and never over a grant made by hand. Remembered when it happens: later changes of the chain change nothing.
 */
export async function markOwnerInvited(userId: string): Promise<boolean> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { referredBy: { select: { email: true } } } });
  if (!u?.referredBy || !isOwnerEmail(u.referredBy.email)) return false;
  const row = await ensureAccess(userId);
  if (row.freeKind) return false;
  await db.accountAccess.update({ where: { userId }, data: { freeKind: "OWNER_INVITE", freeAt: new Date(), freeNote: "Came through the platform owner's link" } });
  forgetAccess(userId);
  return true;
}

// ── bonus points → months of access ────────────────────────────────────────

export const redeemSchema = z.object({ months: z.number().int().min(1).max(12) });

const pointsOf = async (userId: string): Promise<number> => (await db.bonusPoint.aggregate({ where: { userId }, _sum: { points: true } }))._sum.points ?? 0;

/**
 * Spends the person's bonus points on months of access: 3 points a month, counted after the paid period (or the trial, or the bonus already bought).
 * One spending at a time per person. Refused while access costs nothing (free for good, exempt, or the paid model is not on for them).
 */
export async function redeemBonus(userId: string, input: z.infer<typeof redeemSchema>, now = new Date()) {
  const state = await accessOf(userId, now);
  if (!state.applies || state.exempt || state.status === "free_admin" || state.status === "free_owner_invite") throw new ApiError(409, "access_free", "Your access is free: keep your points");
  const cost = input.months * POINTS_PER_MONTH;
  const bonusUntil = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`points:${userId}`}))`;
    const balance = (await tx.bonusPoint.aggregate({ where: { userId }, _sum: { points: true } }))._sum.points ?? 0;
    if (balance < cost) throw new ApiError(409, "not_enough_points", `This needs ${cost} points; you have ${balance}`, { cost, balance });
    const row = await tx.accountAccess.findUniqueOrThrow({ where: { userId } });
    const until = extendBonus(row, input.months, now);
    await tx.bonusPoint.create({ data: { userId, points: -cost, reason: "redeem", note: `${input.months} mo access` } });
    await tx.accountAccess.update({ where: { userId }, data: { bonusUntil: until } });
    return until;
  });
  forgetAccess(userId);
  return { bonusUntil, points: await pointsOf(userId) };
}

/** What the subscription screen shows: the status, the dates, the points. The price and the way to pay are added by the caller (never in the Android app). */
export async function getAccessView(userId: string, now = new Date()) {
  const s = await accessOf(userId, now);
  const r = s.row;
  return {
    applies: s.applies,
    exempt: s.exempt,
    status: s.status,
    source: s.source,
    until: s.until,
    daysLeft: s.daysLeft,
    hasAccess: s.hasAccess || !s.applies || s.exempt,
    blocked: s.blocked,
    trialEndsAt: r?.trialEndsAt ?? null,
    paidUntil: r?.paidUntil ?? null,
    bonusUntil: r?.bonusUntil ?? null,
    graceUntil: r?.graceUntil ?? null,
    cancelAtPeriodEnd: r?.cancelAtPeriodEnd ?? false,
    hasSubscription: !!r?.paypalSubscriptionId,
    points: await pointsOf(userId),
    pointsPerMonth: POINTS_PER_MONTH,
    supportEmail: env().LEGAL_CONTACT_EMAIL ?? null,
  };
}
