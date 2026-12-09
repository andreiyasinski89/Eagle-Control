import { db } from "@/server/db";
import { DEFAULT_PIPELINE_NAME, DEFAULT_STAGES, OLD_LOST_REASONS, defaultFunnel, defaultLang, lostReasonUpgrade } from "@/modules/crm/defaults";

/** The language of the person who owns the workspace: what its first funnel and reasons are given in. */
async function ownerLocale(workspaceId: string): Promise<string | null> {
  const m = await db.membership.findFirst({ where: { workspaceId, role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { user: { select: { locale: true } } } });
  return m?.user.locale ?? null;
}

interface PipelineLike {
  id: string;
  name: string;
  stages: { id: string; name: string; order: number }[];
}

/** Whether this is the funnel every workspace was given at first, with nothing renamed: the pipeline "Sales" and its seven English stages in order. */
export const isUntouchedFunnel = (p: PipelineLike): boolean =>
  p.name === DEFAULT_PIPELINE_NAME && p.stages.length === DEFAULT_STAGES.length && [...p.stages].sort((a, b) => a.order - b.order).every((s, i) => s.name === DEFAULT_STAGES[i]?.name);

/**
 * A workspace made before 0.81 holds its first funnel in English. When the owner works in another language and nothing in the funnel was renamed by hand,
 * the pipeline and its stages get that language's names (same rows, so every deal stays where it is). Returns whether anything changed.
 * It never fails the call that asked: a funnel that could not be renamed is simply left as it was.
 */
export async function localizeFunnel(workspaceId: string, pipelines: PipelineLike[]): Promise<boolean> {
  const target = pipelines.find(isUntouchedFunnel);
  if (!target) return false;
  try {
    const locale = await ownerLocale(workspaceId);
    if (defaultLang(locale) === "en") return false;
    const funnel = defaultFunnel(locale);
    const ordered = [...target.stages].sort((a, b) => a.order - b.order);
    await db.$transaction([db.pipeline.update({ where: { id: target.id }, data: { name: funnel.pipeline } }), ...ordered.map((s, i) => db.pipelineStage.update({ where: { id: s.id }, data: { name: funnel.stages[i] ?? s.name } }))]);
    return true;
  } catch (e) {
    console.error("funnel localization failed", e instanceof Error ? e.message : e);
    return false;
  }
}

/**
 * A workspace made before 0.81 offers five generic reasons in English when a deal is marked lost. Once, when they are still there as they were given:
 * they get the owner's language (same rows, so closed deals keep their reason) and the reasons of people in the network are added next to them.
 * What the owner already changed by hand is left alone. Returns whether anything changed.
 */
export async function upgradeLostReasons(workspaceId: string, names: string[]): Promise<boolean> {
  const old = new Set<string>(OLD_LOST_REASONS);
  if (!names.some((n) => old.has(n))) return false;
  try {
    const locale = await ownerLocale(workspaceId);
    const plan = lostReasonUpgrade(locale);
    if (names.includes(plan.marker)) return false;
    await db.$transaction(async (tx) => {
      for (const [from, to] of plan.rename) await tx.lostReason.updateMany({ where: { workspaceId, name: from }, data: { name: to } });
      await tx.lostReason.createMany({ data: plan.add.map((name) => ({ workspaceId, name })), skipDuplicates: true });
    });
    return true;
  } catch (e) {
    console.error("lost reasons upgrade failed", e instanceof Error ? e.message : e);
    return false;
  }
}
