import { db } from "@/server/db";
import { trialEnd } from "@/modules/access/status";
import { isOwnerEmail } from "./account-access";
import { isGrantedEmail } from "./grants";
import { noticeAccess } from "./access-notices";

export type LaunchKind = "free_owner_invite" | "free_admin" | "trial" | "exempt" | "already";

export interface LaunchRow {
  id: string;
  email: string;
  kind: LaunchKind;
  /** Why: the line the owner reads in the list. */
  reason: string;
}

/**
 * Who gets what when the paid model starts, for everyone who has an account now and no access row yet:
 *  - brought by the platform owner himself (either of his links): free for good;
 *  - marked free by hand before (team access switched on, or a granted address): free, with that as the reason;
 *  - clients of the portal, the owner himself: not in the model;
 *  - everybody else: 7 days counted from the launch day.
 * `apply` writes the rows; without it nothing is written (the owner reads the list first).
 */
export async function planLaunch(launchAt: Date, apply: boolean): Promise<{ rows: LaunchRow[]; counts: Record<LaunchKind, number> }> {
  const users = await db.user.findMany({
    where: { deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, email: true, teamAccess: true, access: { select: { userId: true } }, referredBy: { select: { email: true } }, memberships: { select: { role: true } } },
  });
  const rows: LaunchRow[] = [];
  for (const u of users) {
    const clientOnly = u.memberships.length > 0 && u.memberships.every((m) => m.role === "CLIENT");
    let r: LaunchRow;
    if (u.access) r = { id: u.id, email: u.email, kind: "already", reason: "has an access row already" };
    else if (isOwnerEmail(u.email)) r = { id: u.id, email: u.email, kind: "exempt", reason: "the platform owner" };
    else if (clientOnly) r = { id: u.id, email: u.email, kind: "exempt", reason: "client of the portal" };
    else if (u.referredBy && isOwnerEmail(u.referredBy.email)) r = { id: u.id, email: u.email, kind: "free_owner_invite", reason: "came through the owner's link" };
    else if (u.teamAccess === "ON") r = { id: u.id, email: u.email, kind: "free_admin", reason: "team access was switched on by hand" };
    else if (isGrantedEmail(u.email)) r = { id: u.id, email: u.email, kind: "free_admin", reason: "granted Pro by the owner's list" };
    else r = { id: u.id, email: u.email, kind: "trial", reason: `7 days from ${launchAt.toISOString().slice(0, 10)}` };
    rows.push(r);
    if (!apply) continue;
    if (r.kind === "free_owner_invite") await db.accountAccess.create({ data: { userId: u.id, freeKind: "OWNER_INVITE", freeAt: launchAt, freeNote: r.reason } });
    else if (r.kind === "free_admin") await db.accountAccess.create({ data: { userId: u.id, freeKind: "ADMIN", freeAt: launchAt, freeNote: r.reason } });
    else if (r.kind === "trial") {
      await db.accountAccess.create({ data: { userId: u.id, trialEndsAt: trialEnd(launchAt) } });
      await noticeAccess(u.id, "accessLaunch", trialEnd(launchAt), `access:launch:${launchAt.toISOString().slice(0, 10)}`); // the notice about the change, in their language
    }
  }
  const counts = { free_owner_invite: 0, free_admin: 0, trial: 0, exempt: 0, already: 0 } satisfies Record<LaunchKind, number>;
  for (const r of rows) counts[r.kind]++;
  return { rows, counts };
}
