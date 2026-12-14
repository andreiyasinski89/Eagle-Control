import { getLocale } from "next-intl/server";
import { redirect } from "@/i18n/navigation";

export const dynamic = "force-dynamic";

/** Payment is per account now, not per workspace: the old workspace billing page leads to the subscription screen. */
export default async function BillingPage() {
  return redirect({ href: "/subscription", locale: await getLocale() });
}
