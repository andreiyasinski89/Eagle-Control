import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { ApiError, notFound } from "@/server/http/errors";
import { accessSource, accessStatus, daysLeft } from "@/modules/access/status";
import { accessOf, ensureAccess, forgetAccess, isOwnerEmail } from "./account-access";
import { requireSuperAdmin } from "./admin";
import { syncUser } from "./paypal-billing";

/** The access of several people for the admin list, in one query: the status, where it comes from, when it ends. */
export async function accessSummaries(userIds: string[], now = new Date()) {
  const rows = userIds.length ? await db.accountAccess.findMany({ where: { userId: { in: userIds } } }) : [];
  const by = new Map(rows.map((r) => [r.userId, r]));
  return new Map(
    userIds.map((id) => {
      const r = by.get(id) ?? null;
      const s = accessStatus(r, now);
      return [id, { status: s.status, source: accessSource(s.status), until: s.until, daysLeft: daysLeft(s.until, now), hasRow: !!r }] as const;
    }),
  );
}

/** One person's access for the admin card: the status and every stored date, the note why it is free, and the PayPal subscription id. */
export async function accessDetail(userId: string, now = new Date()) {
  const a = await accessOf(userId, now);
  const r = a.row;
  return {
    applies: a.applies,
    exempt: a.exempt,
    status: a.status,
    source: a.source,
    until: a.until,
    trialEndsAt: r?.trialEndsAt ?? null,
    freeKind: r?.freeKind ?? null,
    freeUntil: r?.freeUntil ?? null,
    freeNote: r?.freeNote ?? null,
    paidUntil: r?.paidUntil ?? null,
    bonusUntil: r?.bonusUntil ?? null,
    graceUntil: r?.graceUntil ?? null,
    cancelAtPeriodEnd: r?.cancelAtPeriodEnd ?? false,
    paypalSubscriptionId: r?.paypalSubscriptionId ?? null,
    paypalStatus: r?.paypalStatus ?? null,
  };
}

const log = (actorId: string, action: string, targetUserId: string, data: Prisma.InputJsonValue) => db.adminLog.create({ data: { actorId, action, targetUserId, data } });

const iso = z.coerce.date();

export const accessActionSchema = z.discriminatedUnion("action", [
  /** Free access by hand: for good (no date) or until a day. The reason is required and stays in the log. */
  z.object({ action: z.literal("free"), until: iso.nullish(), note: z.string().trim().min(3).max(300) }),
  /** The trial is moved to a later day. */
  z.object({ action: z.literal("extend"), until: iso, note: z.string().trim().max(300).optional() }),
  /** Free access taken away (the ordinary rules apply again). */
  z.object({ action: z.literal("unfree"), note: z.string().trim().max(300).optional() }),
]);

/**
 * What only the platform owner may do to somebody's access: make it free (for good or until a day, with the reason), extend the time up to a day,
 * take the free access away. Every act is written to the admin log with the reason.
 */
export async function adminAccessAction(actorId: string, targetId: string, input: z.infer<typeof accessActionSchema>, now = new Date()) {
  await requireSuperAdmin(actorId);
  const u = await db.user.findUnique({ where: { id: targetId }, select: { id: true, email: true, deletedAt: true } });
  if (!u || u.deletedAt) throw notFound("user");
  if (isOwnerEmail(u.email)) throw new ApiError(409, "owner_exempt", "The platform owner never pays");
  const row = await ensureAccess(targetId, now);
  const before = { freeKind: row.freeKind, freeUntil: row.freeUntil?.toISOString() ?? null, trialEndsAt: row.trialEndsAt?.toISOString() ?? null };

  if (input.action === "free") {
    if (input.until && input.until.getTime() <= now.getTime()) throw new ApiError(422, "past_date", "The date has to be in the future");
    await db.accountAccess.update({ where: { userId: targetId }, data: { freeKind: "ADMIN", freeUntil: input.until ?? null, freeNote: input.note, freeAt: now } });
  } else if (input.action === "extend") {
    if (input.until.getTime() <= now.getTime()) throw new ApiError(422, "past_date", "The date has to be in the future");
    await db.accountAccess.update({ where: { userId: targetId }, data: { trialEndsAt: input.until, remindedStages: [] } });
  } else {
    // Gone for good, also an owner-invite grant: the person then has whatever else they have (trial, paid time), or is blocked.
    await db.accountAccess.update({ where: { userId: targetId }, data: { freeKind: null, freeUntil: null, freeNote: null, freeAt: null } });
  }
  forgetAccess(targetId);
  await log(actorId, `access.${input.action}`, targetId, { before, until: "until" in input && input.until ? input.until.toISOString() : null, note: input.note ?? null });
  return accessDetail(targetId, now);
}

/** Reads the person's PayPal subscription now and applies it (when the webhook seems to have missed something). Logged. */
export async function adminPaypalSync(actorId: string, targetId: string) {
  await requireSuperAdmin(actorId);
  const r = await syncUser(targetId);
  await log(actorId, "access.paypal_sync", targetId, { synced: r.synced });
  return { ...r, access: await accessDetail(targetId) };
}
