import { env } from "@/lib/env";
import { db } from "@/server/db";

/**
 * Who may use the Telegram bot. For now only the platform owner(s) (the addresses in SUPERADMIN_EMAILS): the bot carries the sales agent,
 * whose model calls are paid from the owner's Anthropic account. Setting TELEGRAM_OPEN_TO_ALL=true opens it to everybody again.
 * Kept free of other server modules so every Telegram file can use it without an import cycle.
 */
export async function telegramAllowedFor(userId: string): Promise<boolean> {
  if (env().TELEGRAM_OPEN_TO_ALL) return true;
  const owners = (env().SUPERADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (owners.length === 0) return false;
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  return !!u?.email && owners.includes(u.email.trim().toLowerCase());
}
