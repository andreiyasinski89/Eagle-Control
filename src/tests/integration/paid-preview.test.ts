import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x", PAID_PLANS: "false", PAYWALL_ENABLED: "false", PAID_PLANS_PREVIEW_EMAILS: " Tester@X.io , other@x.io " });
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
import { recomputePlans } from "@/server/services/entitlements";
import { isEnforcedFor, paidMode, previewEmails } from "@/server/services/paid-plans";
import { accessOf, forgetAccess, isBlocked } from "@/server/services/account-access";

let close: () => Promise<void>;
let raw: PrismaClient;
const at = (d: number) => new Date(Date.UTC(2040, 0, 1) + d * 86_400_000);
const plan = async (id: string) => (await raw.workspace.findUniqueOrThrow({ where: { id }, select: { plan: true } })).plan;

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
}, 120_000);
afterAll(async () => close?.());

// PAID_PLANS_PREVIEW_EMAILS chooses who the account paywall (7-day trial, then a subscription) applies to while PAYWALL_ENABLED is off.
// It no longer puts anybody's workspace on the old Free plan: every workspace has everything.
describe("the paywall in preview", () => {
  it("reads the listed addresses in any case", () => {
    expect(paidMode()).toBe("preview");
    expect(previewEmails()).toEqual(["tester@x.io", "other@x.io"]);
  });

  it("every workspace keeps Pro, the listed people's too; only the account of a listed person is under the trial", async () => {
    const tester = (await raw.user.create({ data: { email: "TESTER@x.io", createdAt: at(0) } })).id;
    const friend = (await raw.user.create({ data: { email: "friend@x.io", createdAt: at(0) } })).id;
    const t = await createWorkspace(tester, "Tester's");
    const f = await createWorkspace(friend, "Friend's");
    expect(await isEnforcedFor(t.id)).toBe(false);
    await recomputePlans(at(1));
    expect(await plan(t.id)).toBe("PRO");
    expect(await plan(f.id)).toBe("PRO");

    expect((await accessOf(tester, at(1))).status).toBe("trial");
    expect((await accessOf(friend, at(1))).applies).toBe(false);
    forgetAccess(tester);
    expect(await isBlocked(tester, at(30))).toBe(true);
    forgetAccess(friend);
    expect(await isBlocked(friend, at(30))).toBe(false);
  });
});
