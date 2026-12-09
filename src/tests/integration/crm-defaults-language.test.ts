import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./pg";

const holder = vi.hoisted(() => ({ db: null as unknown as PrismaClient }));
vi.mock("@/server/db", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("@/server/storage", () => ({ deleteObject: vi.fn(), presignUpload: vi.fn(), presignDownload: vi.fn() }));
vi.hoisted(() => {
  process.env.APP_URL = "https://meetowl.test";
});

import { createWorkspace } from "@/server/services/workspace";
import { getMyDay } from "@/server/services/crm/my-day";
import { getTouchQueue } from "@/server/services/crm/touch-queue";
import { listLostReasons, listPipelines } from "@/server/services/crm/pipelines";
import { DEFAULT_STAGES, OLD_LOST_REASONS } from "@/modules/crm/defaults";

let close: () => Promise<void>;
let raw: PrismaClient;

beforeAll(async () => {
  const t = await createTestDb();
  raw = t.db;
  holder.db = t.db;
  close = t.close;
}, 120_000);
afterAll(async () => close?.());

const person = (email: string, locale: string) => raw.user.create({ data: { email, locale, timezone: "UTC" } });
const stageNames = async (owner: string, ws: string) => (await listPipelines(owner, ws))[0]!.stages.map((s) => s.name);
const reasonNames = async (owner: string, ws: string) => (await listLostReasons(owner, ws)).map((r) => r.name);

describe("a new workspace starts in the owner's language", () => {
  it("a Russian owner gets a Russian funnel and the reasons of people in the network", async () => {
    const owner = (await person("ru@x.io", "ru")).id;
    const ws = await createWorkspace(owner, "Моя команда");
    const [pipeline] = await listPipelines(owner, ws.id);
    expect(pipeline?.name).toBe("Продажи");
    expect(await stageNames(owner, ws.id)).toEqual(["Новая заявка", "Квалификация", "Встреча / презентация", "Предложение", "Переговоры", "Выиграно", "Потеряно"]);
    const reasons = await reasonNames(owner, ws.id);
    expect(reasons).toEqual(expect.arrayContaining(["Не интересно", "Нет времени", "Не доверяет сетевому бизнесу", "Семья против", "Другое"]));
    expect(reasons.some((r) => /[a-z]/i.test(r))).toBe(false);
  });

  it("an English owner keeps the English names, with the same reasons", async () => {
    const owner = (await person("en@x.io", "en")).id;
    const ws = await createWorkspace(owner, "My team");
    expect(await stageNames(owner, ws.id)).toEqual(DEFAULT_STAGES.map((s) => s.name));
    expect(await reasonNames(owner, ws.id)).toEqual(expect.arrayContaining(["Not interested", "No time", "Family is against", "Other"]));
  });
});

describe("a workspace made before, in English", () => {
  /** What every workspace was given before: the English funnel and the five generic reasons. */
  async function oldWorkspace(email: string, locale: string) {
    const owner = (await person(email, locale)).id;
    const ws = await createWorkspace(owner, `Old ${email}`);
    const p = (await raw.pipeline.findFirstOrThrow({ where: { workspaceId: ws.id }, include: { stages: { orderBy: { order: "asc" } } } }));
    await raw.pipeline.update({ where: { id: p.id }, data: { name: "Sales" } });
    await Promise.all(p.stages.map((s, i) => raw.pipelineStage.update({ where: { id: s.id }, data: { name: DEFAULT_STAGES[i]!.name } })));
    await raw.lostReason.deleteMany({ where: { workspaceId: ws.id } });
    await raw.lostReason.createMany({ data: OLD_LOST_REASONS.map((name) => ({ workspaceId: ws.id, name })) });
    return { owner, ws: ws.id, stages: p.stages.map((s) => s.id) };
  }

  it("is put into the owner's language once, on the same rows, so deals and closed reasons stay where they are", async () => {
    const { owner, ws, stages } = await oldWorkspace("old-ru@x.io", "ru");
    const before = (await raw.lostReason.findMany({ where: { workspaceId: ws } })).map((r) => r.id);
    expect(await stageNames(owner, ws)).toEqual(["Новая заявка", "Квалификация", "Встреча / презентация", "Предложение", "Переговоры", "Выиграно", "Потеряно"]);
    expect((await listPipelines(owner, ws))[0]!.stages.map((s) => s.id)).toEqual(stages);
    const reasons = await listLostReasons(owner, ws);
    expect(reasons.map((r) => r.name)).toEqual(expect.arrayContaining(["Слишком дорого", "Нет денег", "Не интересно", "Нет времени", "Не доверяет сетевому бизнесу", "Семья против"]));
    expect(reasons.some((r) => (OLD_LOST_REASONS as readonly string[]).includes(r.name))).toBe(false);
    expect(before.every((id) => reasons.some((r) => r.id === id))).toBe(true);
    // Again: nothing changes and nothing is added twice.
    expect((await listLostReasons(owner, ws)).length).toBe(reasons.length);
  });

  it("an English owner only gets the reasons of people in the network added; the funnel stays", async () => {
    const { owner, ws } = await oldWorkspace("old-en@x.io", "en");
    expect(await stageNames(owner, ws)).toEqual(DEFAULT_STAGES.map((s) => s.name));
    const reasons = await reasonNames(owner, ws);
    expect(reasons).toEqual(expect.arrayContaining(["Price too high", "Not interested", "No time", "Does not trust network marketing", "Family is against"]));
    expect((await reasonNames(owner, ws)).length).toBe(reasons.length);
  });

  it("what the owner renamed by hand is not touched", async () => {
    const { owner, ws } = await oldWorkspace("old-own@x.io", "ru");
    const first = (await raw.pipelineStage.findFirstOrThrow({ where: { pipeline: { workspaceId: ws }, order: 0 } })).id;
    await raw.pipelineStage.update({ where: { id: first }, data: { name: "Lead" } });
    expect((await stageNames(owner, ws))[0]).toBe("Lead");
    expect((await stageNames(owner, ws))[1]).toBe("Qualification");
  });
});

describe("the number of people waiting is the real one", () => {
  it("is not cut at 200 in My day, nor at 300 in the touch queue, and falls with a touch", async () => {
    const owner = (await person("many@x.io", "ru")).id;
    const ws = await createWorkspace(owner, "Many");
    await raw.workspace.update({ where: { id: ws.id }, data: { plan: "PRO" } });
    const NOW = new Date("2099-03-10T12:00:00.000Z");
    const due = new Date("2099-03-09T00:00:00.000Z");
    const N = 330;
    const nodes = Array.from({ length: N }, (_, i) => ({ type: "CONTACT" as const, title: `Person ${i}`, workspaceId: ws.id, createdById: owner }));
    const created = await raw.node.createManyAndReturn({ data: nodes, select: { id: true } });
    await raw.contact.createMany({ data: created.map((n, i) => ({ nodeId: n.id, workspaceId: ws.id, ownerId: owner, firstName: `Person ${i}`, nextStepAt: due, nextStep: "Write" })) });
    const day = await getMyDay(owner, ws.id, NOW);
    expect(day.contactsDue.length).toBe(200);
    expect(day.contactsDueTotal).toBe(N);
    const q = await getTouchQueue(owner, ws.id, NOW);
    expect(q.items.length).toBe(300);
    expect(q.all).toBe(N);
    // One person is touched and leaves the list: the real number falls by one.
    await raw.contact.update({ where: { nodeId: created[0]!.id }, data: { nextStepAt: null } });
    expect((await getMyDay(owner, ws.id, NOW)).contactsDueTotal).toBe(N - 1);
    expect((await getTouchQueue(owner, ws.id, NOW)).all).toBe(N - 1);
  });
});
