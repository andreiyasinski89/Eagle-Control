import { cache } from "react";
import { z } from "zod";
import { db } from "@/server/db";
import { resolveUiMode, type UiMode } from "@/modules/ui-mode";

export const uiModeSchema = z.object({ mode: z.enum(["simple", "advanced"]) });

/** The mode the person works in: their own choice, or by default simple for someone who came through a platform invitation and advanced for anybody else. */
/** What the frame of every page needs to know about the person, asked once per page however many parts of the page want it. */
export const personFlags = cache((userId: string) => db.user.findUnique({ where: { id: userId }, select: { uiMode: true, referredById: true, deletionRequestedAt: true, locale: true } }));

export async function getUiMode(userId: string): Promise<{ mode: UiMode; chosen: boolean }> {
  const u = await personFlags(userId);
  return { mode: resolveUiMode(u?.uiMode, !!u?.referredById), chosen: u?.uiMode === "simple" || u?.uiMode === "advanced" };
}

export async function setUiMode(userId: string, mode: UiMode) {
  await db.user.update({ where: { id: userId }, data: { uiMode: mode } });
  return getUiMode(userId);
}

const LOCALES = ["en", "ru", "pl", "uk"];
/**
 * The language the person works in is the language of the account: what the server writes for them when they are not looking (a notification, a message
 * in Telegram, an e-mail, the words of a lead) follows it. The switcher in the corner only changes the address of the page, so the page tells the account.
 * Returns whether the account changed.
 */
export async function rememberLanguage(userId: string, saved: string | null | undefined, shown: string): Promise<boolean> {
  if (!LOCALES.includes(shown) || saved === shown) return false;
  try {
    await db.user.update({ where: { id: userId }, data: { locale: shown } });
    return true;
  } catch (e) {
    console.error("language not remembered", e instanceof Error ? e.message : e);
    return false;
  }
}
