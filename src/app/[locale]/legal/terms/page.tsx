import { getTranslations } from "next-intl/server";
import { LegalPage } from "@/features/legal/LegalPage";

export default async function Terms() {
  const t = await getTranslations("legal");
  return (
    <LegalPage title={t("terms")}>
      <h2 className="font-semibold">The service</h2>
      <p>MLM CRM lets teams plan work on mind maps and manage customers. It is early software offered as is, without a promise of uninterrupted availability. Features may change.</p>
      <h2 className="font-semibold">Your account</h2>
      <p>Use a real e-mail address you control and keep access to it: the sign-in link is the key to the account. You are responsible for what happens under it and for the people you invite.</p>
      <h2 className="font-semibold">Your content</h2>
      <p>What you put in stays yours. You give us the right to store and process it only to run the service for you. Do not upload anything unlawful, do not store people&apos;s data without a legal basis, and do not store special categories of data (health, beliefs and the like) unless you have one.</p>
      <h2 className="font-semibold">Acceptable use</h2>
      <p>No attacks on the service or other users, no scraping or load testing without permission, no sending spam, no attempts to access data that is not yours.</p>
      <h2 className="font-semibold">Plans and payment</h2>
      <p>New accounts have 7 days of full access without payment. After that the service costs 10 USD a month, charged automatically through PayPal Subscriptions, unless the account has free access granted by the operator. You can cancel at any time in the app (Subscription); access then runs to the end of the period paid for. Without an active trial or subscription the account is paused: your data is kept and comes back as soon as you pay. See also the cancellation and refunds page.</p>
      <h2 className="font-semibold">Ending</h2>
      <p>You can delete your account at any time (Settings → Account). We may suspend accounts that break these terms or endanger the service.</p>
      <h2 className="font-semibold">Liability</h2>
      <p>To the extent the law allows, the service is provided without warranty and our liability is limited to the amount you paid in the previous twelve months. Nothing here limits liability that cannot be limited by law.</p>
      <h2 className="font-semibold">Changes and law</h2>
      <p>We will tell you about material changes to these terms in the app or by e-mail. The law of the operator&apos;s country applies, without affecting your consumer rights where you live.</p>
    </LegalPage>
  );
}
