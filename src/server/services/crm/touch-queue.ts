import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/server/db";
import { DECLINE_REASONS } from "@/modules/crm/decline";
import { STAGES, type Stage } from "@/modules/crm/people";
import { cleanTouchSettings, OUTCOMES, orderQueue, planTouch, situationFor, type TouchSettings } from "@/modules/crm/touch";
import { addDays } from "@/modules/crm/tracker";
import { isValidTimeZone, todayIn, zonedParts, zonedToUtc } from "@/modules/views/tz";
import { loadWorkspaceMember, logActivity, type Tx } from "@/server/services/nodes/access";
import { getOrCreateReferralLink } from "@/server/services/signup";
import { invalid, loadCrmNode } from "./common";
import { scriptLocale, shownText } from "./scripts";
import { updateContactIn } from "./contacts";
import { contactScope, dueBefore, withScope } from "./scope";
import { staleFilter } from "./stale-people";
import { refreshTemperature } from "./temperature";
import { pushMeetingsSoon } from "./calendar-push";

/** The people shown in one queue; the rest wait for the next one. */
const QUEUE_LIMIT = 300;
const DAY = 86_400_000;

async function zoneOf(userId: string): Promise<{ tz: string; locale: string | null; name: string }> {
  const me = await db.user.findUnique({ where: { id: userId }, select: { timezone: true, locale: true, name: true, firstName: true, email: true } });
  return { tz: me && isValidTimeZone(me.timezone) ? me.timezone : "UTC", locale: me?.locale ?? null, name: me?.firstName?.trim() || me?.name?.trim().split(/\s+/)[0] || me?.email.split("@")[0] || "" };
}

// ── Settings ───────────────────────────────────────────────────────

export const touchSettingsSchema = z.object({
  staleDays: z.number().int().min(7).max(60),
  declineDays: z.number().int().min(60).max(90),
  meetingMovesStage: z.boolean(),
});

export async function getTouchSettings(userId: string, workspaceId: string): Promise<TouchSettings> {
  const m = await loadWorkspaceMember(db, userId, workspaceId, "crm:read");
  return cleanTouchSettings(m.touchSettings);
}

export async function saveTouchSettings(userId: string, workspaceId: string, input: z.infer<typeof touchSettingsSchema>): Promise<TouchSettings> {
  await loadWorkspaceMember(db, userId, workspaceId, "crm:read");
  const settings = cleanTouchSettings(input);
  await db.membership.update({ where: { userId_workspaceId: { userId, workspaceId } }, data: { touchSettings: settings as unknown as Prisma.InputJsonValue } });
  return settings;
}

// ── The queue ──────────────────────────────────────────────────────

const handle = (v: string | undefined | null) => (v ?? "").trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@/, "").replace(/[/?#].*$/, "") || null;
const digits = (v: string | undefined | null) => ((v ?? "").replace(/\D/g, "").length >= 7 ? (v ?? "").replace(/\D/g, "") : null);

/**
 * The people whose turn it is, one card each, in the order to go through them: late first, then the hottest, then those closest to a decision.
 * A card holds what is needed to write to the person without opening anything else: how they are, the last three things that happened,
 * how to reach them, and the words ready for this moment. Only the people the member keeps are in it.
 */
export async function getTouchQueue(userId: string, workspaceId: string, now = new Date(), locale?: string | null, opts: { stale?: boolean } = {}) {
  const member = await loadWorkspaceMember(db, userId, workspaceId, "crm:read");
  const { tz, name: myName } = await zoneOf(userId);
  const today = todayIn(tz, now);
  const dayStart = zonedToUtc(today, "00:00", tz);
  const dayEnd = zonedToUtc(addDays(today, 1), "00:00", tz);
  const scope = await contactScope(db, member);
  const mine = { workspaceId, ownerId: userId, node: { archivedAt: null } } as const;
  // Two numbers beside the list: people with no date who have not been touched for long (the bot's reminder is about them), and late dates to sort out.
  const staleWhere = await staleFilter(userId, workspaceId, now);
  const dueWhere = withScope({ ...mine, ...dueBefore(dayEnd) }, scope);
  const [staleCount, overdueCount, dueCount] = await Promise.all([
    db.contact.count({ where: staleWhere }),
    db.contact.count({ where: withScope({ ...mine, stage: { notIn: ["DECLINED", "NO_REPLY"] }, nextStepAt: { lt: dayStart } }, scope) }),
    // The queue holds the first QUEUE_LIMIT; this is how many are really waiting, the number that falls with every touch.
    db.contact.count({ where: dueWhere }),
  ]);
  const rows = await db.contact.findMany({
    // The list of the day is the people whose date has come; the other list is the people forgotten for long, oldest silence first.
    where: opts.stale ? staleWhere : dueWhere,
    orderBy: opts.stale ? [{ lastContactedAt: { sort: "asc", nulls: "first" } }, { firstName: "asc" }] : [{ nextStepAt: { sort: "asc", nulls: "last" } }, { firstName: "asc" }],
    take: QUEUE_LIMIT,
    include: { company: { select: { legalName: true } } },
  });
  const ids = rows.map((r) => r.nodeId);
  const acts = ids.length
    ? await db.crmActivity.findMany({
        where: { contactId: { in: ids }, OR: [{ completedAt: { not: null } }, { type: { in: ["MEETING", "CALL"] }, dueAt: { gte: now } }] },
        orderBy: [{ createdAt: "desc" }],
        take: ids.length * 6,
        select: { id: true, contactId: true, type: true, subject: true, body: true, outcome: true, completedAt: true, dueAt: true, createdAt: true },
      })
    : [];
  const byContact = new Map<string, typeof acts>();
  for (const a of acts) if (a.contactId) byContact.set(a.contactId, [...(byContact.get(a.contactId) ?? []), a]);

  const dayOf = (d: Date | null) => (d ? zonedParts(d, tz).day : null);
  const items = rows.map((c) => {
    const list = byContact.get(c.nodeId) ?? [];
    const quiet = c.stage === "DECLINED" || c.stage === "NO_REPLY";
    const day = dayOf(quiet ? c.returnAt : c.nextStepAt);
    const lastOutcome = list.find((a) => a.outcome)?.outcome ?? null;
    const meetingHeld = list.some((a) => a.type === "MEETING" && a.completedAt && now.getTime() - a.completedAt.getTime() <= 60 * DAY);
    const m = c.messengers as Record<string, string>;
    return {
      id: c.nodeId,
      name: [c.firstName, c.lastName].filter(Boolean).join(" "),
      firstName: c.firstName,
      stage: c.stage as Stage,
      temperature: c.temperature,
      source: c.source,
      position: c.position,
      companyName: c.company?.legalName ?? null,
      city: c.city,
      country: c.country,
      lastContactedAt: c.lastContactedAt,
      repliedAt: c.repliedAt,
      nextStep: c.nextStep,
      day,
      overdue: !!day && day < today,
      situation: situationFor({ stage: c.stage as Stage, lastOutcome, meetingHeld }),
      lastOutcome,
      telegram: handle(m.telegram),
      whatsapp: digits(m.whatsapp) ?? digits(c.phones[0]),
      phone: c.phones[0] ?? null,
      // As typed: the buttons of the messengers decide what to open from these (a number without its country code opens no chat).
      phones: c.phones,
      messengers: m,
      recent: list.slice(0, 3).map((a) => ({ id: a.id, type: a.type, subject: a.subject, body: a.body, outcome: a.outcome, at: a.completedAt ?? a.dueAt ?? a.createdAt })),
    };
  });
  const ordered = opts.stale ? items : orderQueue(items.map((i) => ({ ...i, day: i.day })));

  const [scripts, link] = await Promise.all([
    db.script.findMany({ where: { workspaceId, OR: [{ ownerId: null }, { ownerId: userId }] }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, title: true, stage: true, situation: true, body: true, ownerId: true, starterKey: true } }),
    getOrCreateReferralLink(userId, workspaceId).then((l) => l.url).catch(() => null),
  ]);
  const lang = await scriptLocale(userId, locale);
  return {
    date: today,
    total: ordered.length,
    /** Everyone waiting in this list, also beyond the first QUEUE_LIMIT. */
    all: opts.stale ? staleCount : dueCount,
    truncated: rows.length >= QUEUE_LIMIT,
    items: ordered,
    mode: opts.stale ? ("stale" as const) : ("due" as const),
    staleCount,
    overdueCount,
    scripts: scripts.map((s) => ({ id: s.id, ...shownText(s, lang), stage: s.stage, situation: s.situation, shared: s.ownerId === null })),
    me: { name: myName, link },
    settings: cleanTouchSettings(member.touchSettings),
  };
}

// ── A result ───────────────────────────────────────────────────────

export const touchResultSchema = z.object({
  outcome: z.enum(OUTCOMES),
  /** The text that was sent, kept with the touch. */
  message: z.string().trim().max(4000).optional(),
  channel: z.enum(["telegram", "whatsapp", "instagram", "copy", "call"]).optional(),
  /** For a meeting that was set: when. */
  meetingAt: z.string().datetime().optional(),
  durationMin: z.number().int().min(5).max(480).optional(),
  /** "Write again in 7 / 14 days": the date that puts the person back into the list. Without it no date is set. */
  nextInDays: z.union([z.literal(7), z.literal(14)]).optional(),
  /** For a no: why. */
  declineReason: z.enum(DECLINE_REASONS).optional(),
  signals: z.array(z.enum(["PRICE_QUESTION"])).max(3).optional(),
  /** The language of the screen the person works in: the words written into the feed and the next step follow it. */
  locale: z.enum(["ru", "en", "pl", "uk"]).optional(),
});

const SUBJECT: Record<string, Record<string, string>> = {
  ru: { REPLIED: "Касание: ответил(а)", NO_REPLY: "Касание: без ответа", WAITING: "Касание: написал(а), жду ответа", MEETING_SET: "Касание: назначена встреча", DECLINED: "Касание: отказ", meeting: "Встреча" },
  en: { REPLIED: "Touch: replied", NO_REPLY: "Touch: no reply", WAITING: "Touch: wrote, waiting for an answer", MEETING_SET: "Touch: meeting set", DECLINED: "Touch: said no", meeting: "Meeting" },
  pl: { REPLIED: "Kontakt: odpowiedział(a)", NO_REPLY: "Kontakt: brak odpowiedzi", WAITING: "Kontakt: napisał(a), czekam na odpowiedź", MEETING_SET: "Kontakt: umówione spotkanie", DECLINED: "Kontakt: odmowa", meeting: "Spotkanie" },
  uk: { REPLIED: "Дотик: відповів(ла)", NO_REPLY: "Дотик: без відповіді", WAITING: "Дотик: написав(ла), чекаю відповіді", MEETING_SET: "Дотик: призначено зустріч", DECLINED: "Дотик: відмова", meeting: "Зустріч" },
};

/**
 * Writes down what came of a touch, in one go: the touch in the person's feed, the new next step with a text that says what to do, the stage when it
 * changes, the day to come back for someone who said no or went quiet, a meeting in the calendar when one was set, and a fresh temperature.
 */
export async function recordTouchResult(userId: string, contactId: string, input: z.infer<typeof touchResultSchema>, now = new Date()) {
  const { tz, locale: saved } = await zoneOf(userId);
  const locale = input.locale ?? saved;
  const today = todayIn(tz, now);
  let meetingId: string | null = null;
  const result = await db.$transaction(async (tx) => {
    const node = await loadCrmNode(tx, userId, contactId, "CONTACT", true);
    const member = await loadWorkspaceMember(tx, userId, node.workspaceId, "crm:write");
    const c = await tx.contact.findUniqueOrThrow({ where: { nodeId: contactId } });
    if (input.outcome === "MEETING_SET" && !input.meetingAt) throw invalid("missing_meeting", "Say when the meeting is");
    if (input.outcome === "DECLINED" && !input.declineReason) throw invalid("missing_reason", "Say why the person said no");

    const unanswered = input.outcome === "NO_REPLY" ? await unansweredInRow(tx, contactId) + 1 : 0;
    const plan = planTouch({
      outcome: input.outcome,
      stage: c.stage as Stage,
      today,
      settings: cleanTouchSettings(member.touchSettings),
      unansweredInRow: unanswered,
      nextInDays: input.nextInDays,
      meetingDay: input.meetingAt ? zonedParts(new Date(input.meetingAt), tz).day : undefined,
      locale,
    });
    const words = SUBJECT[locale === "ru" || locale === "pl" || locale === "uk" ? locale : "en"] as Record<string, string>;
    const touch = await tx.crmActivity.create({
      data: {
        workspaceId: node.workspaceId,
        type: input.channel === "call" ? "CALL" : "MESSAGE",
        subject: words[input.outcome] as string,
        body: input.message || null,
        ownerId: userId,
        contactId,
        dueAt: now,
        completedAt: now,
        outcome: input.outcome,
        signals: input.signals ?? [],
      },
    });
    if (input.outcome === "MEETING_SET") {
      meetingId = (await tx.crmActivity.create({
        data: { workspaceId: node.workspaceId, type: "MEETING", subject: `${words.meeting}: ${[c.firstName, c.lastName].filter(Boolean).join(" ")}`, ownerId: userId, contactId, dueAt: new Date(input.meetingAt as string), durationMin: input.durationMin ?? 30 },
        select: { id: true },
      })).id;
    }
    // The stage and the next step go through the same door as every other change to a person: the stage event, the guards, the temperature.
    await updateContactIn(tx, userId, contactId, {
      ...(plan.stage && plan.stage !== c.stage ? { stage: plan.stage } : {}),
      nextStep: plan.nextStep,
      nextStepAt: plan.day ? `${plan.day}T00:00:00.000Z` : null,
      ...(input.outcome === "DECLINED" ? { declineReason: input.declineReason } : {}),
    });
    await tx.contact.update({ where: { nodeId: contactId }, data: { lastContactedAt: now, returnAt: plan.returnAt ? new Date(`${plan.returnAt}T00:00:00.000Z`) : null } });
    const temperature = await refreshTemperature(tx, contactId, now);
    // How the person stood before this touch, so a touch written down by a mistaken press can be taken back exactly (see undoTouch).
    const before = { stage: c.stage, stageChangedAt: c.stageChangedAt.toISOString(), nextStep: c.nextStep, nextStepAt: c.nextStepAt?.toISOString() ?? null, returnAt: c.returnAt?.toISOString() ?? null };
    return { before, activityId: touch.id, outcome: input.outcome, stage: plan.stage ?? c.stage, nextStep: plan.nextStep, nextStepAt: plan.day ? `${plan.day}T00:00:00.000Z` : null, returnAt: plan.returnAt ?? null, cooled: plan.cooled, temperature };
    // A result is dozens of small queries in one go. With the database far from the server (or waking up) they can pass the 5 seconds a transaction
    // is allowed by default, and the press then fails once and works the second time; so it is given room.
  }, { timeout: 30_000, maxWait: 15_000 });
  if (meetingId) pushMeetingsSoon([meetingId]); // the meeting set goes into the Google Calendar, if connected
  return result;
}

/** How many touches in a row, the latest first, went without an answer. A touch with no recorded result stops the count. */
async function unansweredInRow(tx: Tx, contactId: string): Promise<number> {
  const last = await tx.crmActivity.findMany({ where: { contactId, outcome: { not: null } }, orderBy: { completedAt: { sort: "desc", nulls: "last" } }, take: 10, select: { outcome: true } });
  let n = 0;
  for (const a of last) {
    if (a.outcome === "WAITING") continue; // a message still waiting for its answer neither adds to the silence nor ends it
    if (a.outcome !== "NO_REPLY") break;
    n++;
  }
  return n;
}

// ── Sorting out the late dates ─────────────────────────────────────

export const overdueSchema = z.object({
  /** `clear`: take the date off (the person is not forgotten: the bot reminds when the silence gets long). `in7` / `in14`: write again in 7 / 14 days from today. */
  mode: z.enum(["clear", "in7", "in14"]),
  /** Only count, change nothing. */
  dryRun: z.boolean().optional(),
});

/**
 * The late dates of the member's own people (not those who rest, they have their own day to come back) in one go, once the person has said which way:
 * dates taken off, or all moved to 7 or 14 days from today. What was written as the next step stays, only the date changes.
 */
export async function resolveOverdue(userId: string, workspaceId: string, input: z.infer<typeof overdueSchema>, now = new Date()) {
  const member = await loadWorkspaceMember(db, userId, workspaceId, "crm:write");
  const { tz } = await zoneOf(userId);
  const today = todayIn(tz, now);
  const dayStart = zonedToUtc(today, "00:00", tz);
  const scope = await contactScope(db, member, { write: true });
  const where = withScope({ workspaceId, ownerId: userId, node: { archivedAt: null }, stage: { notIn: ["DECLINED", "NO_REPLY"] }, nextStepAt: { lt: dayStart } }, scope);
  const count = await db.contact.count({ where });
  if (input.dryRun || count === 0) return { count, changed: 0 };
  const date = input.mode === "clear" ? null : new Date(`${addDays(today, input.mode === "in7" ? 7 : 14)}T00:00:00.000Z`);
  const done = await db.$transaction(async (tx) => {
    const r = await tx.contact.updateMany({ where, data: { nextStepAt: date } });
    await logActivity(tx, { workspaceId, nodeId: null, actorId: userId, action: "touches.overdue_resolved", diff: { mode: input.mode, changed: r.count } });
    return r.count;
  });
  return { count, changed: done };
}

// ── Taking a touch back ─────────────────────────────────────────────

export const undoTouchSchema = z.object({
  activityId: z.string().min(1),
  /** The person as they were before the touch, as the touch itself reported it. */
  before: z.object({
    stage: z.string(),
    stageChangedAt: z.string().datetime(),
    nextStep: z.string().max(200).nullable(),
    nextStepAt: z.string().datetime().nullable(),
    returnAt: z.string().datetime().nullable(),
  }),
});

const UNDO_WINDOW_MS = 15 * 60_000;

/**
 * "Undo" after a touch that was written down by itself (the chat button in the queue). Only one's own "wrote, waiting" touch, only for a short while:
 * the record goes, the person's stage, next step and day to come back are put back, and the last touch and temperature are counted again.
 */
export async function undoTouch(userId: string, contactId: string, input: z.infer<typeof undoTouchSchema>, now = new Date()) {
  return db.$transaction(async (tx) => {
    await loadCrmNode(tx, userId, contactId, "CONTACT", true);
    const a = await tx.crmActivity.findUnique({ where: { id: input.activityId } });
    if (!a || a.contactId !== contactId || a.ownerId !== userId || a.outcome !== "WAITING" || now.getTime() - a.createdAt.getTime() > UNDO_WINDOW_MS) throw invalid("cannot_undo", "This touch can no longer be taken back");
    const b = input.before;
    if (!(STAGES as readonly string[]).includes(b.stage)) throw invalid("cannot_undo", "Unknown stage");
    await tx.crmActivity.delete({ where: { id: a.id } });
    const last = await tx.crmActivity.findFirst({ where: { contactId, type: { in: ["CALL", "EMAIL", "MEETING", "MESSAGE"] }, completedAt: { not: null }, NOT: { signals: { has: "INBOUND" } } }, orderBy: { completedAt: "desc" }, select: { completedAt: true } });
    await tx.contact.update({
      where: { nodeId: contactId },
      data: { stage: b.stage as Stage, stageChangedAt: new Date(b.stageChangedAt), nextStep: b.nextStep, nextStepAt: b.nextStepAt ? new Date(b.nextStepAt) : null, returnAt: b.returnAt ? new Date(b.returnAt) : null, lastContactedAt: last?.completedAt ?? null },
    });
    await refreshTemperature(tx, contactId, now);
    return { undone: true };
  });
}
