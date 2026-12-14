"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { api, ApiFailure } from "@/features/mindmap/api";

type Status = "free_admin" | "free_owner_invite" | "active" | "trial" | "bonus" | "grace" | "blocked";

interface AccessView {
  applies: boolean;
  exempt: boolean;
  status: Status;
  until: string | null;
  daysLeft: number;
  hasAccess: boolean;
  blocked: boolean;
  paidUntil: string | null;
  cancelAtPeriodEnd: boolean;
  hasSubscription: boolean;
  points: number;
  pointsPerMonth: number;
  android: boolean;
  price: { amount: number; currency: string; period: string } | null;
  supportEmail: string | null;
  canPay: boolean;
  payments: { id: string; amount: string; currency: string; paidAt: string }[];
}

/**
 * The subscription screen. A person whose access is over sees nothing else of the app, so this screen has to say clearly what happened, that the
 * data is safe, and what to do. Inside the Android app (Google Play rules) it never shows a price, a way to pay or a link to the website.
 */
export function SubscriptionPanel() {
  const t = useTranslations("subscription");
  const locale = useLocale();
  const qc = useQueryClient();
  const { data, isLoading, isError } = useQuery({ queryKey: ["access"], queryFn: () => api.get<AccessView>("/api/v1/account/access") });
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState<"return" | "cancel" | null>(null);

  // Back from the PayPal page: read the subscription from PayPal (access changes only by PayPal's own word, never by this redirect).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("paypal");
    if (p !== "return" && p !== "cancel") return;
    setBack(p);
    if (p === "return") void api.post("/api/v1/account/access/sync").catch(() => undefined).then(() => qc.invalidateQueries({ queryKey: ["access"] }));
  }, [qc]);

  const subscribe = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api.post<{ url: string }>("/api/v1/account/access/subscribe");
      window.location.href = r.url;
    } catch (e) {
      setError(e instanceof ApiFailure ? e.message : t("error"));
      setBusy(false);
    }
  };
  const cancel = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.post("/api/v1/account/access/cancel");
      await qc.invalidateQueries({ queryKey: ["access"] });
    } catch (e) {
      setError(e instanceof ApiFailure ? e.message : t("error"));
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <div className="mx-auto max-w-xl p-6"><SkeletonRows rows={4} /></div>;
  if (isError || !data) return <p role="alert" className="mx-auto max-w-xl p-6 text-sm text-danger">{t("error")}</p>;

  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale) : "—");
  const pay = !data.android;
  const free = data.status === "free_admin" || data.status === "free_owner_invite";
  const redeemable = pay && data.applies && !data.exempt && !free;
  const most = Math.min(12, Math.floor(data.points / data.pointsPerMonth));

  const redeem = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await api.post<{ bonusUntil: string }>("/api/v1/account/access/redeem", { months });
      setDone(r.bonusUntil);
      setMonths(1);
      await qc.invalidateQueries({ queryKey: ["access"] });
    } catch (e) {
      setError(e instanceof ApiFailure ? e.message : t("error"));
    } finally {
      setBusy(false);
    }
  };

  // Inside the Android app a person without access gets one neutral sentence: no price, no button, no link.
  if (data.android && data.blocked) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <p className="rounded-lg border border-border bg-card p-5 text-base" data-testid="android-inactive">
          {t("androidInactive")}
        </p>
      </div>
    );
  }

  const card = (() => {
    if (!data.applies || data.exempt) return { tone: "muted", title: null, text: t("notRequired") };
    switch (data.status) {
      case "trial":
        return { tone: "info", title: t("trialTitle"), text: t("trialText", { n: data.daysLeft, date: date(data.until) }) };
      case "active":
        return { tone: "ok", title: t("activeTitle"), text: data.cancelAtPeriodEnd ? t("activeCancelled", { date: date(data.until) }) : t("activeText", { date: date(data.until) }) };
      case "bonus":
        return { tone: "ok", title: t("bonusTitle"), text: t("bonusText", { date: date(data.until) }) };
      case "grace":
        return { tone: "warn", title: t("graceTitle"), text: t("graceText", { date: date(data.until) }) };
      case "free_admin":
        return { tone: "ok", title: t("freeAdminTitle"), text: data.until ? t("freeAdminUntil", { date: date(data.until) }) : t("freeAdminText") };
      case "free_owner_invite":
        return { tone: "ok", title: t("freeOwnerTitle"), text: t("freeOwnerText") };
      default:
        return { tone: "warn", title: t("blockedTitle"), text: t("blockedText") };
    }
  })();
  const toneClass = card.tone === "warn" ? "bg-[var(--health-yellow)]/20" : card.tone === "ok" ? "bg-[var(--health-green)]/10" : card.tone === "info" ? "bg-primary/10" : "bg-muted";

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-6">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <section className={`rounded-lg border border-border p-4 ${toneClass}`} data-testid={`access-${data.status}`}>
        {card.title && <h2 className="text-base font-semibold">{card.title}</h2>}
        <p className="mt-1 text-sm" data-testid="access-text">
          {card.text}
        </p>
        {data.hasAccess && (
          <p className="mt-3 text-sm">
            <Link href="/" className="font-medium underline">
              {t("back")}
            </Link>
          </p>
        )}
      </section>

      {pay && data.applies && !data.exempt && !free && (
        <section className="rounded-lg border border-border bg-card p-4">
          {data.price && <p className="text-sm" data-testid="price">{t("price")}</p>}
          {back === "return" && data.status !== "active" && <p role="status" className="mt-2 text-sm" data-testid="pay-checking">{t("payChecking")}</p>}
          {back === "cancel" && <p role="status" className="mt-2 text-sm text-muted-foreground">{t("payCancelled")}</p>}
          {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
          {data.canPay ? (
            <Button className="mt-3 min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => void subscribe()} data-testid="pay-button">
              {t("payButton")}
            </Button>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="pay-pending">
              {t("payPending")}
            </p>
          )}

          {data.supportEmail && (
            <p className="mt-3">
              <a className="text-sm font-medium underline" href={`mailto:${data.supportEmail}`} data-testid="support-link">
                {t("support")}
              </a>
            </p>
          )}
        </section>
      )}

      {pay && data.hasSubscription && data.status === "active" && !data.cancelAtPeriodEnd && (
        <section className="rounded-lg border border-border bg-card p-4">
          <p className="text-sm text-muted-foreground">{t("cancelHint", { date: date(data.paidUntil) })}</p>
          <Button variant="outline" className="mt-3 min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => window.confirm(t("cancelConfirm", { date: date(data.paidUntil) })) && void cancel()} data-testid="cancel-button">
            {t("cancelButton")}
          </Button>
        </section>
      )}

      {pay && data.payments.length > 0 && (
        <section className="rounded-lg border border-border bg-card p-4" data-testid="payments">
          <h2 className="text-sm font-semibold">{t("historyTitle")}</h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {data.payments.map((p) => (
              <li key={p.id} className="flex justify-between gap-3">
                <span>{date(p.paidAt)}</span>
                <span className="tabular-nums">{p.amount} {p.currency}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {redeemable && (
        <section className="rounded-lg border border-border bg-card p-4" data-testid="points">
          <h2 className="text-sm font-semibold">{t("pointsTitle")}</h2>
          <p className="mt-1 text-sm">
            {t("pointsBalance", { n: data.points })} <span className="text-muted-foreground">{t("pointsRate", { n: data.pointsPerMonth })}</span>
          </p>
          {data.hasSubscription && data.status === "active" && !data.cancelAtPeriodEnd && <p className="mt-2 text-sm text-muted-foreground">{t("pointsWarn")}</p>}
          {done && (
            <p role="status" className="mt-2 rounded-md bg-[var(--health-green)]/10 px-3 py-2 text-sm" data-testid="points-done">
              {t("pointsDone", { date: date(done) })}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
          {most > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select aria-label={t("pointsMonths")} className="h-11 rounded-md border border-border bg-background px-3 text-sm md:h-9" value={Math.min(months, most)} onChange={(e) => setMonths(Number(e.target.value))} data-testid="points-months">
                {Array.from({ length: most }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {t("pointsOption", { n, cost: n * data.pointsPerMonth })}
                  </option>
                ))}
              </select>
              <Button className="min-h-11 md:min-h-9" disabled={busy} onClick={() => void redeem()} data-testid="points-redeem">
                {t("pointsRedeem")}
              </Button>
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">{t("pointsHow", { n: data.pointsPerMonth })}</p>
          )}
        </section>
      )}

      {pay && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <Link href="/legal/terms" className="underline">
            {t("terms")}
          </Link>
          <Link href="/legal/privacy" className="underline">
            {t("privacy")}
          </Link>
          <Link href="/legal/refunds" className="underline">
            {t("refunds")}
          </Link>
        </p>
      )}
    </div>
  );
}
