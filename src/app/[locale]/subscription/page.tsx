import { LogOut } from "lucide-react";
import { BrandLogo } from "@/components/brand";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { QueryProvider } from "@/components/query-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { AccountPanel } from "@/features/account/AccountPanel";
import { SubscriptionPanel } from "@/features/account/SubscriptionPanel";
import { db } from "@/server/db";
import { redirect } from "@/i18n/navigation";
import { auth, signOut } from "@/server/auth";
import { getTranslations } from "next-intl/server";

export const dynamic = "force-dynamic";

/**
 * The subscription screen. A person whose access is not active lands here from everywhere and sees nothing else (their data is kept).
 * It is outside every workspace, so it works for someone who is blocked.
 */
export default async function SubscriptionPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const session = await auth();
  if (!session?.user?.id) return redirect({ href: { pathname: "/sign-in", query: { callbackUrl: "/subscription" } }, locale });
  const t = await getTranslations("subscription");
  const me = await db.user.findUnique({ where: { id: session.user.id }, select: { email: true } });
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4">
        <BrandLogo className="font-semibold" />
        <div className="flex items-center gap-2">
          <LocaleSwitcher />
          <ThemeToggle />
          <form
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <Button variant="ghost" size="sm" type="submit" className="min-h-11 md:min-h-8" data-testid="sign-out">
              <LogOut className="size-4" />
              {t("signOut")}
            </Button>
          </form>
        </div>
      </header>
      <QueryProvider>
        <SubscriptionPanel />
        {/* The right to take the data away and to delete the account does not depend on having paid. */}
        {me && <AccountPanel dataOnly email={me.email} avatar={null} profile={{ firstName: "", lastName: "", phone: "", telegram: "" }} />}
      </QueryProvider>
    </div>
  );
}
