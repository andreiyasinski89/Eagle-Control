import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x", SUPERADMIN_EMAILS: "boss@example.com" });
});
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn(async () => undefined) }));

import { createWorkspace } from "@/server/services/workspace";
import { platformSummary } from "@/server/services/admin";

let close: () => Promise<void>;
let raw: PrismaClient;
let boss: string;
let anna: string;

const DAY = 86_400_000;
const user = (email: string, data: Record<string, unknown> = {}) => raw.user.create({ data: { email, ...data } });
const session = (userId: string, daysLeft: number) => raw.session.create({ data: { userId, sessionToken: `t-${userId}-${daysLeft}`, expires: new Date(Date.now() + daysLeft * DAY) } });

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
  boss = (await user("boss@example.com")).id;
  anna = (await user("anna@x.io", { createdAt: new Date(Date.now() - 3 * DAY) })).id;
  const ws = await createWorkspace(anna, "Anna's team");
  // Bob came by Anna's invitation and sits in her workspace; Carl came alone and has nothing; Dina is blocked and left a deletion request.
  const bob = await user("bob@x.io", { referredById: anna, createdAt: new Date(Date.now() - 20 * DAY) });
  await raw.membership.create({ data: { userId: bob.id, workspaceId: ws.id, role: "MEMBER" } });
  const carl = await user("carl@x.io", { createdAt: new Date(Date.now() - 60 * DAY) });
  await user("dina@x.io", { suspendedAt: new Date(), deletionRequestedAt: new Date(), createdAt: new Date(Date.now() - 100 * DAY) });
  await user("gone@x.io", { deletedAt: new Date() });
  await session(anna, 29); // used yesterday
  await session(bob.id, 15); // last used about two weeks ago
  await session(carl.id, -2); // expired
}, 120_000);
afterAll(async () => close?.());

describe("the owner's summary of the platform", () => {
  it("counts everyone with an account, erased ones aside, and how they came", async () => {
    const s = await platformSummary(boss);
    expect(s.total).toBe(5); // boss, anna, bob, carl, dina
    expect(s.registered).toEqual({ today: 1, week: 2, month: 3 }); // boss (now), + anna (3 days), + bob (20 days)
    expect(s.invited).toBe(1);
    expect(s.cameAlone).toBe(4);
    expect(s.suspended).toBe(1);
    expect(s.leaving).toBe(1);
  });

  it("counts those who are in nobody's team: only their own place, or nothing", async () => {
    const s = await platformSummary(boss);
    // boss, anna (owner of her own), carl and dina have no place in another's workspace; bob does.
    expect(s.alone).toBe(4);
  });

  it("counts use by the sign-ins still open: this week, this month", async () => {
    const s = await platformSummary(boss);
    expect(s.active).toEqual({ week: 1, month: 2 });
  });

  it("is for the platform owner only", async () => {
    await expect(platformSummary(anna)).rejects.toMatchObject({ status: 404 });
  });
});
