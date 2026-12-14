/**
 * Access to the app is per account. This is the one place that turns what is stored about an account into a status:
 * everything else (the gate, the screens, the admin, the e-mails) asks here.
 */

export const TRIAL_DAYS = 7;
/** After a failed payment the account keeps its access for this many days. */
export const GRACE_DAYS = 3;
/** Bonus points that make one month of access, and how long that month is. */
export const POINTS_PER_MONTH = 3;
export const MONTH_DAYS = 30;
const DAY = 86_400_000;

export type FreeKind = "OWNER_INVITE" | "ADMIN";
export const FREE_KINDS: readonly FreeKind[] = ["OWNER_INVITE", "ADMIN"];

export type AccessStatus = "free_admin" | "free_owner_invite" | "active" | "trial" | "bonus" | "grace" | "blocked";

/** What is stored about an account (the fields of AccountAccess that decide the status). */
export interface AccessFields {
  trialEndsAt: Date | null;
  freeKind: string | null;
  freeUntil: Date | null;
  paidUntil: Date | null;
  graceUntil: Date | null;
  bonusUntil: Date | null;
}

export interface AccessResult {
  status: AccessStatus;
  /** Where the access ends: the end of the trial, the paid period, the bonus months or the grace days. Null: it does not end, or there is none. */
  until: Date | null;
  hasAccess: boolean;
}

const after = (d: Date | null, now: Date): d is Date => !!d && d.getTime() > now.getTime();

/**
 * The status of an account at `now`. The first source that is running wins, in this order:
 * free access by hand, free access as the platform owner's invitee, a paid period (also a cancelled subscription until its period ends),
 * the trial, bonus months, the grace days after a failed payment. Nothing running: blocked.
 */
export function accessStatus(a: AccessFields | null, now: Date): AccessResult {
  if (!a) return { status: "blocked", until: null, hasAccess: false };
  if (a.freeKind === "ADMIN" && (a.freeUntil === null || after(a.freeUntil, now))) return { status: "free_admin", until: a.freeUntil, hasAccess: true };
  if (a.freeKind === "OWNER_INVITE") return { status: "free_owner_invite", until: null, hasAccess: true };
  if (after(a.paidUntil, now)) return { status: "active", until: a.paidUntil, hasAccess: true };
  if (after(a.trialEndsAt, now)) return { status: "trial", until: a.trialEndsAt, hasAccess: true };
  if (after(a.bonusUntil, now)) return { status: "bonus", until: a.bonusUntil, hasAccess: true };
  if (after(a.graceUntil, now)) return { status: "grace", until: a.graceUntil, hasAccess: true };
  return { status: "blocked", until: null, hasAccess: false };
}

/** Whole days left until `until`, counting a started day (never negative). */
export const daysLeft = (until: Date | null, now: Date): number => (until ? Math.max(0, Math.ceil((until.getTime() - now.getTime()) / DAY)) : 0);

export const trialEnd = (from: Date): Date => new Date(from.getTime() + TRIAL_DAYS * DAY);
export const graceEnd = (from: Date): Date => new Date(from.getTime() + GRACE_DAYS * DAY);

/**
 * The end of the bonus time after `months` more months are bought: counted from the end of the paid period, the trial or the bonus time already
 * bought, whichever is latest, or from now. (Bonus months are after what is already there, so nothing is lost.)
 */
export function extendBonus(a: Pick<AccessFields, "paidUntil" | "trialEndsAt" | "bonusUntil">, months: number, now: Date): Date {
  const from = Math.max(now.getTime(), a.paidUntil?.getTime() ?? 0, a.trialEndsAt?.getTime() ?? 0, a.bonusUntil?.getTime() ?? 0);
  return new Date(from + months * MONTH_DAYS * DAY);
}

/** Where a person's access comes from, for the admin and the subscription screen: how it began, not whether it runs. */
export function accessSource(status: AccessStatus): "trial" | "subscription" | "owner_invite" | "admin" | "bonus" | "grace" | "none" {
  switch (status) {
    case "free_admin":
      return "admin";
    case "free_owner_invite":
      return "owner_invite";
    case "active":
      return "subscription";
    case "trial":
      return "trial";
    case "bonus":
      return "bonus";
    case "grace":
      return "grace";
    default:
      return "none";
  }
}

export type ReminderStage = "3" | "1" | "0";

const utcDay = (d: Date) => Math.floor(d.getTime() / DAY);

/**
 * The trial reminder due now: "3" from three calendar days before the end, "1" from the day before, "0" on the last day (while the trial still runs).
 * Only the latest stage reached is returned, so a missed day does not send two e-mails at once; null when the trial is over or has not come near.
 * The caller keeps what was already sent (AccountAccess.remindedStages).
 */
export function trialReminderStage(trialEndsAt: Date | null, now: Date): ReminderStage | null {
  if (!after(trialEndsAt, now)) return null;
  const d = utcDay(trialEndsAt) - utcDay(now);
  if (d <= 0) return "0";
  if (d <= 1) return "1";
  if (d <= 3) return "3";
  return null;
}
