import { db } from "@/server/db";
import { awaitsAnswer } from "@/modules/crm/reply";
import { dayScore } from "@/modules/crm/day-score";
import { occurrences, type Repeat } from "@/modules/nodes/repeat";
import { isValidTimeZone, todayIn, zonedToUtc } from "@/modules/views/tz";
import { can } from "@/server/policies";
import { loadWorkspaceMember } from "@/server/services/nodes/access";
import { fullName, NO_TOUCH_DAYS } from "./common";
import { contactScope, dueBefore, withScope } from "./scope";
import { toCard } from "./deals";
import { keepDay } from "./day-history";

const DAY = 86_400_000;

/**
 * "My day": everything that wants the signed-in person's attention, Agile and CRM side by side.
 * Rule-based reminders (no touch for a month, stuck deals, passed close dates) are computed here, at read
 * time; scheduled e-mail delivery needs the background queue that arrives with Phase 4.
 *
 * "Today" is the day in the person's own time zone. Deadlines are dates, so tasks are matched by that date;
 * meetings and calls are instants, so they are matched by the real span of the person's day.
 * `plan` is the day's plan against its fact, and the percentages that come from them (see `dayScore`).
 */
export async function computeMyDay(userId: string, workspaceId: string, now = new Date()) {
  const membership = await loadWorkspaceMember(db, userId, workspaceId, "workspace:read");
  const me = await db.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  const timeZone = me && isValidTimeZone(me.timezone) ? me.timezone : "UTC";
  const localDay = todayIn(timeZone, now);
  // Dates (deadlines) live at midnight UTC of their day.
  const start = new Date(`${localDay}T00:00:00.000Z`);
  const end = new Date(start.getTime() + DAY);
  // Instants (meetings, calls) fall inside the real span of the person's day.
  const nextDay = end.toISOString().slice(0, 10);
  const dayFrom = zonedToUtc(localDay, "00:00", timeZone);
  const dayTo = zonedToUtc(nextDay, "00:00", timeZone);
  const crm = can(membership, "crm:read");
  const full = can(membership, "crm:full");

  let reachable: string[] | undefined;
  if (membership.role === "GUEST" || membership.role === "CLIENT") {
    reachable = (await db.projectMember.findMany({ where: { userId }, select: { nodeId: true } })).map((p) => p.nodeId);
  }

  const taskRows = await db.node.findMany({
    where: {
      workspaceId,
      assigneeId: userId,
      archivedAt: null,
      type: { in: ["TASK", "SUBTASK"] },
      status: { notIn: ["DONE", "CANCELLED"] },
      progress: { lt: 100 },
      dueDate: { lt: end },
      ...(reachable ? { rootId: { in: reachable } } : {}),
    },
    orderBy: { dueDate: "asc" },
    take: 100,
    select: { id: true, title: true, type: true, dueDate: true, progress: true, health: true, rootId: true },
  });
  const projects = await db.node.findMany({ where: { id: { in: [...new Set(taskRows.map((t) => t.rootId).filter((x): x is string => !!x))] } }, select: { id: true, title: true } });
  const projectTitle = new Map(projects.map((p) => [p.id, p.title]));
  const tasks = taskRows.map((t) => ({ id: t.id, title: t.title, type: t.type, dueDate: t.dueDate, progress: t.progress, health: t.health, projectId: t.rootId, projectTitle: t.rootId ? (projectTitle.get(t.rootId) ?? null) : null }));

  const todayPrefix = localDay;
  // The span of a day touches two or three UTC dates; ask for those and keep what really starts inside the day.
  const utcDates: string[] = [];
  for (let t = Math.floor(dayFrom.getTime() / DAY) * DAY; t < dayTo.getTime(); t += DAY) utcDates.push(new Date(t).toISOString().slice(0, 10));
  const events = (
    await db.node.findMany({
      where: {
        workspaceId,
        type: "EVENT",
        archivedAt: null,
        // A repeating event starts long before today; its dates are worked out below.
        AND: [
          { OR: [...utcDates.map((d) => ({ data: { path: ["startsAt"], string_starts_with: d } })), ...(["DAILY", "WEEKLY", "MONTHLY"] as const).map((f) => ({ data: { path: ["repeat", "freq"], equals: f } }))] },
          { data: { path: ["attendeeIds"], array_contains: [userId] } },
        ],
        ...(reachable ? { rootId: { in: reachable } } : {}),
      },
      select: { id: true, title: true, rootId: true, data: true, status: true },
    })
  )
    .flatMap((e) => {
      const d = e.data as { startsAt?: string; endsAt?: string; meetingUrl?: string; repeat?: Repeat };
      return occurrences({ startsAt: d.startsAt, endsAt: d.endsAt, repeat: d.repeat }, dayFrom, dayTo).map((o) => ({ id: e.id, title: e.title, projectId: e.rootId, startsAt: o.start.toISOString() as string | null, endsAt: o.end ? o.end.toISOString() : null, meetingUrl: d.meetingUrl ?? null, repeats: !!d.repeat, done: !d.repeat && e.status === "DONE" }));
    })
    .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));

  const dueReminders = await db.reminder.findMany({ where: { userId, done: false, remindAt: { lte: now } }, orderBy: { remindAt: "asc" }, take: 50 });
  const reminderNodes = dueReminders.length ? await db.node.findMany({ where: { id: { in: dueReminders.map((r) => r.targetNodeId) } }, select: { id: true, title: true, type: true } }) : [];
  const reminders = dueReminders.map((r) => ({ id: r.id, remindAt: r.remindAt, target: reminderNodes.find((n) => n.id === r.targetNodeId) ?? null }));

  // Plan against fact. Tasks: those due today (finished or not) and those that were due earlier and got finished today.
  const [plannedTaskRows, clearedTaskEvents, tracked] = await Promise.all([
    db.node.findMany({
      where: { workspaceId, assigneeId: userId, archivedAt: null, type: { in: ["TASK", "SUBTASK"] }, status: { not: "CANCELLED" }, dueDate: { gte: start, lt: end }, ...(reachable ? { rootId: { in: reachable } } : {}) },
      select: { status: true, progress: true },
    }),
    db.nodeStatusEvent.findMany({
      where: { toStatus: "DONE", at: { gte: dayFrom, lt: dayTo }, node: { workspaceId, assigneeId: userId, archivedAt: null, dueDate: { lt: start }, ...(reachable ? { rootId: { in: reachable } } : {}) } },
      select: { nodeId: true },
    }),
    db.timeEntry.aggregate({ where: { userId, workspaceId, date: start }, _sum: { minutes: true } }),
  ]);
  const taskPair = { planned: plannedTaskRows.length, done: plannedTaskRows.filter((r) => r.status === "DONE" || r.progress >= 100).length };
  const nowMs = now.getTime();
  const meetingPair = { planned: events.length, done: events.filter((e) => e.done || new Date(e.endsAt ?? (e.startsAt as string)).getTime() <= nowMs).length };
  const finishPlan = (followUps: { planned: number; done: number }, backlogOpen: number, extraCleared: number, extraMeetings: { planned: number; done: number }) => {
    const meetings = { planned: meetingPair.planned + extraMeetings.planned, done: meetingPair.done + extraMeetings.done };
    const counts = { tasks: taskPair, meetings, followUps, backlogOpen: tasks.filter((t) => t.dueDate && t.dueDate < start).length + backlogOpen, backlogCleared: new Set(clearedTaskEvents.map((e) => e.nodeId)).size + extraCleared };
    return { ...counts, trackedMinutes: tracked._sum.minutes ?? 0, ...dayScore(counts) };
  };

  const empty = { crmTasks: [], scheduled: [], crmDay: [], contactsDue: [], contactsDueTotal: 0, contactsDone: [], awaitingReply: [], dealsNeedingNextStep: [], attention: { staleDeals: [], coldContacts: [] } };
  if (!crm) {
    return { date: todayPrefix, timeZone, tasks: { overdue: tasks.filter((t) => t.dueDate && t.dueDate < start), today: tasks.filter((t) => t.dueDate && t.dueDate >= start) }, events, reminders, crm: false as const, ...empty, plan: finishPlan({ planned: 0, done: 0 }, 0, 0, { planned: 0, done: 0 }), counts: { total: tasks.length + events.length + reminders.length } };
  }

  const actInclude = { contact: { select: { firstName: true, lastName: true } }, company: { select: { legalName: true } }, deal: { select: { node: { select: { title: true } } } } } as const;
  // People whose next step is due today or late (the "plan of the day" list), and people reached today (their step was closed, so they left that list).
  const scope = await contactScope(db, membership);
  const mine = { workspaceId, ownerId: userId, node: { archivedAt: null } } as const;
  const dueWhere = withScope({ ...mine, ...dueBefore(dayTo) }, scope);
  const [dueRows, dueTotal, reachedRows, repliedRows] = await Promise.all([
    db.contact.findMany({
      where: dueWhere,
      orderBy: [{ nextStepAt: { sort: "asc", nulls: "last" } }, { firstName: "asc" }],
      take: 200,
    }),
    // The list shows the first 200; the number the person steers by is how many are really waiting, which falls with every touch.
    db.contact.count({ where: dueWhere }),
    db.contact.findMany({ where: withScope({ ...mine, lastContactedAt: { gte: dayFrom, lt: dayTo } }, scope), orderBy: { firstName: "asc" }, take: 200 }),
    // People who wrote back; the ones still waiting for us are picked below (the rule compares two columns).
    db.contact.findMany({ where: withScope({ ...mine, repliedAt: { not: null } }, scope), orderBy: { repliedAt: "asc" }, take: 300, select: { nodeId: true, firstName: true, lastName: true, repliedAt: true, lastContactedAt: true } }),
  ]);
  const [crmTasks, scheduled, needNext, openDeals, dayActivities, clearedFollowUps] = await Promise.all([
    db.crmActivity.findMany({ where: { workspaceId, ownerId: userId, type: "TASK", completedAt: null, dueAt: { lt: dayTo } }, orderBy: { dueAt: "asc" }, take: 100, include: actInclude }),
    db.crmActivity.findMany({ where: { workspaceId, ownerId: userId, type: { not: "TASK" }, completedAt: null, dueAt: { gte: dayFrom, lt: dayTo } }, orderBy: { dueAt: "asc" }, take: 50, include: actInclude }),
    db.deal.findMany({
      where: { workspaceId, ownerId: userId, ...(full ? {} : { nodeId: { in: [] } }), stage: { isWon: false, isLost: false }, node: { archivedAt: null }, OR: [{ nextStep: null }, { nextStep: "" }, { nextStepAt: { lt: end } }] },
      include: { node: { select: { title: true, position: true, createdAt: true } }, stage: true, company: { select: { legalName: true } }, primaryContact: { select: { firstName: true, lastName: true } } },
      take: 100,
    }),
    db.deal.findMany({
      where: { workspaceId, ownerId: userId, ...(full ? {} : { nodeId: { in: [] } }), stage: { isWon: false, isLost: false }, node: { archivedAt: null } },
      include: { node: { select: { title: true, position: true, createdAt: true } }, stage: true, company: { select: { legalName: true } }, primaryContact: { select: { firstName: true, lastName: true } } },
      take: 300,
    }),
    // What belongs to today: planned for today, or logged as done today (a call or meeting written down afterwards has no date of its own).
    // A task finished today that was due earlier is counted as cleared backlog below, not here.
    db.crmActivity.findMany({
      where: { workspaceId, ownerId: userId, type: { not: "NOTE" }, OR: [{ dueAt: { gte: dayFrom, lt: dayTo } }, { type: { not: "TASK" }, completedAt: { gte: dayFrom, lt: dayTo } }] },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: 100,
      include: actInclude,
    }),
    db.crmActivity.count({ where: { workspaceId, ownerId: userId, type: "TASK", completedAt: { gte: dayFrom, lt: dayTo }, dueAt: { lt: dayFrom } } }),
  ]);
  const act = (a: (typeof crmTasks)[number]) => ({
    id: a.id,
    type: a.type,
    subject: a.subject,
    dueAt: a.dueAt,
    durationMin: a.durationMin,
    overdue: !!a.dueAt && !a.completedAt && a.dueAt < dayFrom,
    done: !!a.completedAt,
    contactId: a.contactId,
    companyId: a.companyId,
    contactName: a.contact ? [a.contact.firstName, a.contact.lastName].filter(Boolean).join(" ") : null,
    companyName: a.company?.legalName ?? null,
    dealId: a.dealId,
    dealTitle: a.deal?.node.title ?? null,
  });

  const person = (c: (typeof dueRows)[number], done: boolean) => ({
    id: c.nodeId,
    name: fullName(c.firstName, c.lastName),
    stage: c.stage,
    temperature: c.temperature,
    nextStep: c.nextStep,
    nextStepAt: c.nextStepAt,
    overdue: !!c.nextStepAt && c.nextStepAt.toISOString().slice(0, 10) < localDay,
    done,
  });
  const contactsDue = dueRows.map((c) => person(c, false));
  // Waiting for our answer: shown at the top of the day at once, not only after the 24-hour red flag. Oldest reply first.
  const awaitingReply = repliedRows.filter((c) => awaitsAnswer(c.repliedAt, c.lastContactedAt)).slice(0, 50).map((c) => ({ id: c.nodeId, name: fullName(c.firstName, c.lastName), repliedAt: c.repliedAt as Date }));
  // A call or meeting logged today already counts as that item; only the remaining reached people count here, so nobody is counted twice.
  const actContacts = new Set(dayActivities.map((a) => a.contactId).filter((x): x is string => !!x));
  const dueIds = new Set(dueRows.map((c) => c.nodeId));
  const contactsDone = reachedRows.filter((c) => !dueIds.has(c.nodeId) && !actContacts.has(c.nodeId)).map((c) => person(c, true));
  const dueToday = contactsDue.filter((c) => !c.overdue).length;

  const cards = openDeals.map((d) => toCard(d, now));
  const coldBefore = new Date(now.getTime() - NO_TOUCH_DAYS * DAY);
  const contactIds = [...new Set(cards.map((c) => c.contactId).filter((x): x is string => !!x))];
  const cold = contactIds.length
    ? await db.contact.findMany({ where: { nodeId: { in: contactIds }, node: { archivedAt: null }, OR: [{ lastContactedAt: null }, { lastContactedAt: { lt: coldBefore } }] }, select: { nodeId: true, firstName: true, lastName: true, lastContactedAt: true, company: { select: { legalName: true } } }, take: 50 })
    : [];

  // Everything the person planned in the CRM for today is one plan against fact. Meetings are the number people steer by (presentations a day),
  // so a CRM meeting counts with the meetings, next to the calendar events, and only there; calls, e-mails, messages and tasks are the follow-ups.
  // A CRM meeting is held when it is marked done; a calendar event is held once it has ended.
  const meetingActs = dayActivities.filter((a) => a.type === "MEETING");
  const otherActs = dayActivities.filter((a) => a.type !== "MEETING");
  const plan = finishPlan(
    { planned: otherActs.length + dueToday + contactsDone.length, done: otherActs.filter((a) => a.completedAt).length + contactsDone.length },
    crmTasks.filter((a) => a.dueAt && a.dueAt < dayFrom).length + (contactsDue.length - dueToday),
    clearedFollowUps,
    { planned: meetingActs.length, done: meetingActs.filter((a) => a.completedAt).length },
  );

  const result = {
    date: todayPrefix,
    timeZone,
    plan,
    crm: true as const,
    tasks: { overdue: tasks.filter((t) => t.dueDate && t.dueDate < start), today: tasks.filter((t) => t.dueDate && t.dueDate >= start) },
    events,
    reminders,
    crmTasks: crmTasks.map(act),
    scheduled: scheduled.map(act),
    crmDay: dayActivities.map(act),
    contactsDue,
    contactsDueTotal: dueTotal,
    contactsDone,
    awaitingReply,
    dealsNeedingNextStep: needNext.map((d) => toCard(d, now)),
    attention: {
      staleDeals: cards.filter((c) => c.health === "RED").slice(0, 20),
      coldContacts: cold.map((c) => ({ id: c.nodeId, name: [c.firstName, c.lastName].filter(Boolean).join(" "), companyName: c.company?.legalName ?? null, lastContactedAt: c.lastContactedAt })),
    },
  };
  const total = tasks.length + events.length + reminders.length + result.crmTasks.length + result.scheduled.length + contactsDue.length + awaitingReply.length + result.dealsNeedingNextStep.length + result.attention.staleDeals.length + result.attention.coldContacts.length;
  return { ...result, counts: { total } };
}

/** The day as the person sees it, and, as a side effect, the day's numbers are kept for the history (and yesterday is closed if it was not). */
export async function getMyDay(userId: string, workspaceId: string, now = new Date()) {
  const day = await computeMyDay(userId, workspaceId, now);
  await keepDay(userId, workspaceId, day.date, day.timeZone, day.plan).catch((e) => console.error("day history", e instanceof Error ? e.message : e));
  return day;
}
