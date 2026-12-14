import { db } from "@/server/db";
import { sendMail } from "@/server/mail";
import { env } from "@/lib/env";
import { accessStatus, trialReminderStage, type ReminderStage } from "@/modules/access/status";
import { notify } from "./notify";
import { noticeText } from "./notice-text";
import { accessOf, isOwnerEmail, paywallAppliesTo } from "./account-access";

export type AccessNotice = "accessTrial3" | "accessTrial1" | "accessTrial0" | "accessPaid" | "accessFailed" | "accessBlocked" | "accessCancelled" | "accessLaunch";

const dateText = (d: Date, locale: string) => d.toLocaleDateString(locale === "ru" || locale === "pl" || locale === "uk" ? locale : "en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Tells a person something about their access, once per `dedupe` key: in the bell and by e-mail, in their own language (the "billing" kind).
 * A person with no workspace has no bell to write to: they get the e-mail alone. Never throws: a notice must not fail the payment that caused it.
 */
export async function noticeAccess(userId: string, kind: AccessNotice, date: Date, dedupe: string): Promise<boolean> {
  try {
    const u = await db.user.findUnique({ where: { id: userId }, select: { email: true, locale: true, deletedAt: true, suspendedAt: true, memberships: { orderBy: { createdAt: "asc" }, select: { workspaceId: true }, take: 1 } } });
    if (!u || u.deletedAt || u.suspendedAt) return false;
    const params = { date: dateText(date, u.locale) };
    const ws = u.memberships[0]?.workspaceId;
    if (ws) return (await notify({ userId, workspaceId: ws, kind: "billing", title: kind, url: "/subscription", dedupeKey: dedupe, text: { key: kind, params } })) !== null;
    const said = noticeText(u.locale, { key: kind, params });
    if (!said) return false;
    const link = `${env().APP_URL}/subscription`;
    await sendMail({ to: u.email, subject: said.title, text: `${said.title}\n\n${said.body ?? ""}\n\n${link}`, html: `<p><b>${said.title}</b></p><p>${said.body ?? ""}</p><p><a href="${link}">MLM CRM</a></p>` });
    return true;
  } catch (e) {
    console.error("access notice failed", kind, e instanceof Error ? e.message : e);
    return false;
  }
}

const STAGE: Record<ReminderStage, AccessNotice> = { "3": "accessTrial3", "1": "accessTrial1", "0": "accessTrial0" };
const DAY = 86_400_000;

/**
 * The daily round: the trial reminders (3 days, 1 day, on the day it ends) for people whose trial is running, and one "your access is paused" notice for
 * people whose time ended in the last 3 days. Each is sent once (the key holds the date it is about). People the paid model does not apply to, the owner and free accounts get nothing.
 */
export async function sendAccessReminders(now = new Date()): Promise<{ trial: number; blocked: number }> {
  const from = new Date(now.getTime() - 3 * DAY);
  const to = new Date(now.getTime() + 4 * DAY);
  const inRange = { gte: from, lte: to };
  const rows = await db.accountAccess.findMany({
    where: { freeKind: null, OR: [{ trialEndsAt: inRange }, { paidUntil: inRange }, { graceUntil: inRange }, { bonusUntil: inRange }] },
    take: 2000,
    select: { userId: true, trialEndsAt: true, paidUntil: true, graceUntil: true, bonusUntil: true, freeKind: true, freeUntil: true, user: { select: { email: true } } },
  });
  let trial = 0;
  let blocked = 0;
  for (const r of rows) {
    if (isOwnerEmail(r.user.email) || !paywallAppliesTo(r.user.email)) continue;
    const a = await accessOf(r.userId, now);
    if (a.exempt) continue;
    const s = accessStatus(r, now);
    const stage = s.status === "trial" ? trialReminderStage(r.trialEndsAt, now) : null;
    if (stage && r.trialEndsAt && (await noticeAccess(r.userId, STAGE[stage], r.trialEndsAt, `access:trial${stage}:${r.trialEndsAt.toISOString()}`))) trial++;
    if (!s.hasAccess) {
      const end = [r.trialEndsAt, r.paidUntil, r.graceUntil, r.bonusUntil].filter((d): d is Date => !!d).sort((x, y) => y.getTime() - x.getTime())[0];
      if (end && end <= now && end >= from && (await noticeAccess(r.userId, "accessBlocked", end, `access:blocked:${end.toISOString()}`))) blocked++;
    }
  }
  return { trial, blocked };
}
