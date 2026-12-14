import { getTranslations } from "next-intl/server";
import { LegalPage } from "@/features/legal/LegalPage";

/** Draft text: the operator has it reviewed by a lawyer (the page says so at its top). */
export default async function Refunds() {
  const t = await getTranslations("legal");
  return (
    <LegalPage title={t("refunds")}>
      <h2 className="font-semibold">Price and billing</h2>
      <p>New accounts have 7 days of full access without payment and without a payment card. After that the subscription costs 10 USD a month. It renews automatically every month through PayPal until you cancel it. The first charge is made when you subscribe, and then once a month on the same day.</p>
      <h2 className="font-semibold">How to cancel</h2>
      <p>Open the Subscription page in the app and press &ldquo;Cancel the subscription&rdquo;. You can also cancel in your PayPal account (Settings → Payments → Manage automatic payments). Cancelling stops the next charge. Your access stays until the end of the period you have already paid for, and nothing is deleted.</p>
      <h2 className="font-semibold">Refunds</h2>
      <p>A payment that has been made is not refunded for the part of the period already used. If you were charged by mistake, charged twice, or charged after you cancelled, write to us within 14 days of the charge and we will refund it. Where the law of your country gives you a right of withdrawal or another right to a refund, that right is not limited by this page.</p>
      <h2 className="font-semibold">When a payment fails</h2>
      <p>If PayPal cannot collect a monthly payment, we tell you and keep your access for 3 more days. If the payment is still not made, the account is paused: you can only open the Subscription page. Your data is kept and everything comes back as soon as you pay.</p>
      <h2 className="font-semibold">Free access</h2>
      <p>The operator may give free access to some accounts, for a time or without an end, and may take it away. When free access ends, the same rules apply as for any account.</p>
      <h2 className="font-semibold">Questions</h2>
      <p>Write to the contact address shown at the top of this page.</p>
    </LegalPage>
  );
}
