import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x", PAID_PLANS: "false", PAYWALL_ENABLED: "true", SUPERADMIN_EMAILS: "boss@example.com" });
});
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn(async (m: { to: string; subject: string; text: string }) => void mail.sent.push(m)) }));

import { createWorkspace } from "@/server/services/workspace";
import { noticeAccess, sendAccessReminders } from "@/server/services/access-notices";
import { planLaunch } from "@/server/services/access-launch";

let close: () => Promise<void>;
let raw: PrismaClient;
const at = (d: number, h = 8) => new Date(Date.UTC(2040, 0, 1, h) + d * 86_400_000);
let n = 0;
const mk = async (locale = "en", trialEndsAt: Date | null = null, workspace = true) => {
  const u = await raw.user.create({ data: { email: `n${++n}@x.io`, locale, createdAt: at(0), ...(trialEndsAt ? { access: { create: { trialEndsAt } } } : {}) } });
  if (workspace) await createWorkspace(u.id, `W${n}`);
  return u.id;
};
const bell = (id: string) => raw.notification.findMany({ where: { userId: id, kind: "billing" }, select: { payload: true, pendingChannels: true, dedupeKey: true } });

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
}, 120_000);
afterAll(async () => close?.());

describe("trial reminders", () => {
  it("send 3 days, 1 day and the last-day notice, each once, in the person's language", async () => {
    const ru = await mk("ru", at(7, 15));
    const en = await mk("en", at(7, 15));
    await sendAccessReminders(at(4)); // 3 calendar days before the end
    await sendAccessReminders(at(4, 20)); // the same day again: nothing new
    expect(await bell(ru)).toHaveLength(1);
    expect(JSON.stringify((await bell(ru))[0]?.payload)).toContain("3 дня");
    expect(JSON.stringify((await bell(en))[0]?.payload)).toContain("3 days left");
    expect((await bell(en))[0]?.pendingChannels).toContain("email");
    await sendAccessReminders(at(6));
    await sendAccessReminders(at(7, 9));
    expect((await bell(en)).map((b) => b.dedupeKey).sort()).toHaveLength(3);
  });

  it("send nothing to free accounts or to people the paid model does not reach", async () => {
    const free = await mk("en", at(7, 15));
    await raw.accountAccess.update({ where: { userId: free }, data: { freeKind: "ADMIN" } });
    await sendAccessReminders(at(6));
    expect(await bell(free)).toHaveLength(0);
  });
});

describe("the paused notice", () => {
  it("is sent once, only for time that ended in the last 3 days", async () => {
    const recent = await mk("en", at(20, 8));
    const old = await mk("en", at(2, 8));
    await sendAccessReminders(at(21));
    await sendAccessReminders(at(22));
    expect((await bell(recent)).filter((b) => b.dedupeKey?.startsWith("access:blocked"))).toHaveLength(1);
    expect((await bell(old)).filter((b) => b.dedupeKey?.startsWith("access:blocked"))).toHaveLength(0);
  });
});

describe("a person with no workspace", () => {
  it("gets the notice by e-mail alone", async () => {
    const id = await mk("pl", null, false);
    mail.sent.length = 0;
    expect(await noticeAccess(id, "accessPaid", at(30), "access:paid:test")).toBe(true);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.subject).toBe("Płatność otrzymana");
  });
});

describe("the launch notice", () => {
  it("goes to the people who get 7 days when the list is applied, not on a dry run", async () => {
    const id = await mk("uk");
    const dry = await planLaunch(at(100), false);
    expect(dry.rows.find((r) => r.id === id)?.kind).toBe("trial");
    expect(await bell(id)).toHaveLength(0);
    await planLaunch(at(100), true);
    expect(JSON.stringify((await bell(id))[0]?.payload)).toContain("платним");
  });
});
