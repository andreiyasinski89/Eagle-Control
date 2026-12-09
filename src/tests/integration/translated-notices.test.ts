import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

vi.hoisted(() => {
  Object.assign(process.env, { DATABASE_URL: "postgresql://x", AUTH_SECRET: "x", APP_URL: "https://meetowl.test" });
});
const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string; html: string }[] }));
vi.mock("@/server/mail", () => ({ sendMail: vi.fn(async (m: { to: string; subject: string; text: string; html: string }) => void mail.sent.push(m)) }));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));

import { sendChallenge } from "@/server/services/account";
import { createInvitation } from "@/server/services/invitation";
import { createWorkspace } from "@/server/services/workspace";
import { rememberLanguage } from "@/server/services/ui-mode";
import { codeMail, deletedMail, deletionBlockedMail, deletionScheduledMail, feedWords, inviteMail } from "@/server/services/mail-words";

let close: () => Promise<void>;
let raw: PrismaClient;

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
}, 120_000);
afterAll(async () => close?.());

const person = (email: string, locale: string) => raw.user.create({ data: { email, locale } });
const saved = async (id: string) => (await raw.user.findUniqueOrThrow({ where: { id } })).locale;

describe("the language of the account follows the language the person works in", () => {
  it("is saved when the screen is in another language, and not written when nothing changed", async () => {
    const id = (await person("lang@x.io", "en")).id;
    expect(await rememberLanguage(id, "en", "ru")).toBe(true);
    expect(await saved(id)).toBe("ru");
    expect(await rememberLanguage(id, "ru", "ru")).toBe(false);
    expect(await rememberLanguage(id, "ru", "xx")).toBe(false);
    expect(await saved(id)).toBe("ru");
  });
});

describe("the e-mails about the account speak the language of the account", () => {
  it("the confirmation code goes out in Russian to a Russian account, in English to an English one", async () => {
    const ru = (await person("code-ru@x.io", "ru")).id;
    const en = (await person("code-en@x.io", "en")).id;
    await sendChallenge(ru, "admin");
    expect(mail.sent.at(-1)).toMatchObject({ to: "code-ru@x.io" });
    expect(mail.sent.at(-1)!.subject).toMatch(/^Ваш код подтверждения MLM CRM: \d{6}$/);
    expect(mail.sent.at(-1)!.text).toMatch(/подтвердить важные действия.*: \d{6}\n/);
    await sendChallenge(en, "admin");
    expect(mail.sent.at(-1)!.subject).toMatch(/^Your MLM CRM confirmation code: \d{6}$/);
  });

  it("the deletion mails, the receipt and the invitation have all four languages and no leftover English in the other three", () => {
    const when = new Date("2099-01-01T00:00:00Z");
    for (const l of ["ru", "pl", "uk"]) {
      for (const m of [codeMail(l, "delete", "123456"), deletionScheduledMail(l, when, false), deletionScheduledMail(l, when, true), deletionBlockedMail(l, ["Team"]), deletedMail(l), inviteMail(l, "Team", "https://x/i")]) {
        expect(`${m.subject} ${m.text}`).not.toMatch(/\b(Your|account|deleted|invited|code|Use this|It works)\b/);
      }
    }
    expect(deletionScheduledMail("en", when, true).text).toBe("Your account is being deleted now.");
    expect(deletionScheduledMail("ru", when, false).subject).toBe("Ваш аккаунт MLM CRM будет удалён");
    expect(inviteMail("ru", "Команда", "https://x/i").html).toContain("Принять приглашение");
    expect(feedWords("ru").project("Сайт")).toBe("Создан проект: Сайт");
    expect(feedWords("de").imported).toBe("Imported note");
  });

  it("an invitation is written in the language of the person who invites", async () => {
    const boss = (await person("boss@x.io", "ru")).id;
    const ws = await createWorkspace(boss, "Команда");
    await raw.workspace.update({ where: { id: ws.id }, data: { plan: "PRO" } });
    await createInvitation({ workspaceId: ws.id, email: "new@x.io", role: "MEMBER", crmAccess: false, projectIds: [], actor: { userId: boss, role: "OWNER" } } as never);
    expect(mail.sent.at(-1)).toMatchObject({ to: "new@x.io" });
    expect(mail.sent.at(-1)!.subject).toContain("Вас приглашают");
  });
});
