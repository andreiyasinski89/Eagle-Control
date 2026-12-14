import { getTranslations } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { auth } from "@/server/auth";
import { db } from "@/server/db";
import { isBlocked } from "@/server/services/account-access";
import { OnboardingForm } from "./onboarding-form";

export const dynamic = "force-dynamic";

export default async function OnboardingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const session = await auth();
  if (!session?.user?.id) return redirect({ href: "/sign-in", locale });
  if (await isBlocked(session.user.id)) return redirect({ href: "/subscription", locale });
  const t = await getTranslations("onboarding");
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { name: true, firstName: true, lastName: true, referredBy: { select: { name: true, email: true } } } });
  // Someone who came through a link may let whoever invited them see a summary of their activity; the choice is theirs and starts off.
  const inviter = me?.referredBy ? (me.referredBy.name?.trim() || me.referredBy.email.split("@")[0] || "") : "";
  // Accounts made before the split have only a display name: split it at the first space.
  const words = (me?.name ?? "").trim().split(/\s+/).filter(Boolean);
  const firstName = me?.firstName ?? (me?.lastName ? "" : (words[0] ?? ""));
  const lastName = me?.lastName ?? (me?.firstName ? "" : words.slice(1).join(" "));
  const suggestion = firstName ? t("suggestion", { name: firstName }) : "";
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <OnboardingForm firstName={firstName} lastName={lastName} suggestion={suggestion} inviter={inviter} />
    </main>
  );
}
