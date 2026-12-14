import { env } from "@/lib/env";

export type PaidMode = "off" | "preview" | "on";

const list = (v: string | undefined) => (v ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
export const previewEmails = (): string[] => list(env().PAID_PLANS_PREVIEW_EMAILS);

/** What the switch says: everyone free (off), the listed owners' workspaces under paid rules (preview), or everyone (on). */
export function paidMode(): PaidMode {
  if (env().PAID_PLANS) return "on";
  return previewEmails().length > 0 ? "preview" : "off";
}

/**
 * Whether the old workspace-level paid rules (the Free plan's limits, the Pro locks, the workspace trial) apply to this workspace. Only when
 * PAID_PLANS is on, which stays off: there is no Free plan in the paid model. Payment is per account (see services/account-access.ts), and
 * PAID_PLANS_PREVIEW_EMAILS now chooses who the account paywall applies to, not who gets the old workspace rules. The old code stays, dormant.
 */
export async function isEnforcedFor(workspaceId: string): Promise<boolean> {
  void workspaceId; // the answer no longer depends on the workspace
  return paidMode() === "on";
}
