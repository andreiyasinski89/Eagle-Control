import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { ANDROID_COOKIE } from "@/modules/app/android";
import { Link } from "@/i18n/navigation";
import { accessOf, paywallPossible } from "@/server/services/account-access";

/**
 * Above the workspace: for an account on the 7-day trial how many days are left, and for one in the grace days after a failed payment until when
 * access goes on. Inside the Android app (Google Play rules) the days only, no link to pay.
 */
export async function TrialBanner({ userId }: { userId: string }) {
  if (!paywallPossible()) return null;
  const a = await accessOf(userId);
  if (!a.applies || a.exempt || (a.status !== "trial" && a.status !== "grace")) return null;
  const t = await getTranslations("subscription");
  const locale = await getLocale();
  const urgent = a.status === "grace" || a.daysLeft <= 3;
  const android = (await cookies()).get(ANDROID_COOKIE)?.value === "android";
  return (
    <div role="status" data-testid="trial-banner" className={urgent ? "flex flex-wrap items-center justify-center gap-3 bg-[var(--health-yellow)] px-4 py-1.5 text-sm text-black" : "flex flex-wrap items-center justify-center gap-3 bg-primary/15 px-4 py-1.5 text-sm"}>
      {a.status === "grace" ? t("bannerGrace", { date: a.until ? a.until.toLocaleDateString(locale) : "" }) : t("bannerTrial", { n: a.daysLeft })}
      {!android && (
        <Link href="/subscription" className="font-medium underline">
          {t("bannerOpen")}
        </Link>
      )}
    </div>
  );
}
