import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://x",
    AUTH_SECRET: "test-auth-secret",
    APP_URL: "https://app.example.test",
    SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"),
    TELEGRAM_BOT_TOKEN: "tg-token",
    TELEGRAM_WEBHOOK_SECRET: "tg-secret",
    TELEGRAM_BOT_USERNAME: "owl_bot",
    SUPERADMIN_EMAILS: " Boss@Example.com ",
    JOBS_MODE: "inline",
  });
});

const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn(async () => undefined) }));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));

import { createWorkspace } from "@/server/services/workspace";
import { createLinkCode, handleUpdate, telegramStatus } from "@/server/integrations/telegram";
import { telegramAllowedFor } from "@/server/integrations/telegram-access";
import { deliverAgentRun } from "@/server/integrations/telegram-agent";

let close: () => Promise<void>;
let raw: PrismaClient;
let boss: string;
let client: string;
let bossWs: string;
let clientWs: string;
const sentTexts: string[] = [];

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      sentTexts.push(String((JSON.parse(String(init?.body ?? "{}")) as { text?: string }).text ?? ""));
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
  boss = (await raw.user.create({ data: { email: "boss@example.com", name: "Boss" } })).id;
  client = (await raw.user.create({ data: { email: "client@example.com", name: "Client" } })).id;
  bossWs = (await createWorkspace(boss, "Boss")).id;
  clientWs = (await createWorkspace(client, "Client")).id;
  await raw.workspace.updateMany({ data: { plan: "PRO" } });
}, 120_000);
afterAll(async () => close?.());

const update = (chatId: number, text: string) => ({ message: { text, chat: { id: chatId, type: "private", first_name: "X" } } });

describe("The Telegram bot is for the platform owner only", () => {
  it("knows the owner by the address in SUPERADMIN_EMAILS, in any case", async () => {
    expect(await telegramAllowedFor(boss)).toBe(true);
    expect(await telegramAllowedFor(client)).toBe(false);
  });

  it("lets the owner connect a chat and refuses everybody else a link code", async () => {
    const code = await createLinkCode(boss, bossWs);
    await handleUpdate(update(111, `/start ${code.code}`));
    expect(await telegramStatus(boss, bossWs)).toMatchObject({ allowed: true, linked: true });

    await expect(createLinkCode(client, clientWs)).rejects.toMatchObject({ status: 403, code: "telegram_owner_only" });
    expect(await telegramStatus(client, clientWs)).toMatchObject({ allowed: false, linked: false });
  });

  it("does not link a chat with a code that was made before the ban, and sends nothing to a client's chat", async () => {
    // A code and a chat that exist from before the restriction.
    await raw.userIntegration.create({ data: { userId: client, workspaceId: clientWs, kind: "TELEGRAM", externalId: "222", config: {} } });
    sentTexts.length = 0;
    await handleUpdate(update(222, "/today"));
    expect(sentTexts.join("\n")).toContain("platform owner only");

    sentTexts.length = 0;
    const r = await deliverAgentRun({ userId: client, workspaceId: clientWs, role: "morning_briefing", output: "секретный брифинг", since: new Date(0) });
    expect(r.delivered).toBe(false);
    expect(sentTexts.join("\n")).not.toContain("секретный брифинг");

    // The owner still gets theirs.
    const mine = await deliverAgentRun({ userId: boss, workspaceId: bossWs, role: "morning_briefing", output: "брифинг владельца", since: new Date(0) });
    expect(mine.delivered).toBe(true);
    expect(sentTexts.join("\n")).toContain("брифинг владельца");
  });
});
