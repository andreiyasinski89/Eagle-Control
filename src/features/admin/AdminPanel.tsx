"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CheckCircle2, Gift, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiFailure } from "@/features/mindmap/api";
import { Link } from "@/i18n/navigation";
import { StepUp } from "./StepUp";
import { cn } from "@/lib/utils";

type Plan = "FREE" | "PRO" | "ENTERPRISE";
/** Team access (free Pro for the owner's network): the platform owner, set on/off by hand, free through who brought them, or not in the team. */
type TeamAccess = "owner" | "on" | "off" | "chain" | "none";
interface AccessInfo {
  status: "free_admin" | "free_owner_invite" | "active" | "trial" | "bonus" | "grace" | "blocked";
  source: string;
  until: string | null;
  daysLeft: number;
}
interface AccessCard extends AccessInfo {
  applies: boolean;
  exempt: boolean;
  trialEndsAt: string | null;
  freeKind: string | null;
  freeUntil: string | null;
  freeNote: string | null;
  paidUntil: string | null;
  bonusUntil: string | null;
  graceUntil: string | null;
  cancelAtPeriodEnd: boolean;
  paypalSubscriptionId: string | null;
  paypalStatus: string | null;
}
interface Row {
  access: AccessInfo | null;
  teamAccess: TeamAccess;
  id: string;
  name: string | null;
  email: string;
  createdAt: string;
  suspended: boolean;
  isSuperAdmin: boolean;
  invitedBy: string | null;
  invitedCount: number;
  points: number;
  workspaces: { id: string; name: string; plan: Plan }[];
}
interface List {
  mode: "off" | "preview" | "on";
  total: number;
  page: number;
  pageSize: number;
  items: Row[];
}
interface Summary {
  total: number;
  registered: { today: number; week: number; month: number };
  invited: number;
  cameAlone: number;
  alone: number;
  suspended: number;
  leaving: number;
  active: { week: number; month: number };
}
interface Detail {
  id: string;
  access: AccessCard;
  teamAccess: TeamAccess;
  email: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  telegram: string | null;
  locale: string;
  timezone: string;
  createdAt: string;
  termsAcceptedAt: string | null;
  suspendedAt: string | null;
  isSuperAdmin: boolean;
  invitedBy: { id: string; name: string } | null;
  invited: { id: string; name: string; at: string | null }[];
  points: number;
  pointsLog: { id: string; points: number; reason: string; note: string | null; at: string }[];
  workspaces: { id: string; name: string; slug: string; plan: Plan; role: string; crm: string; members: number; contacts: number | null }[];
  actions: { id: string; action: string; at: string; data: Record<string, unknown> }[];
}

/**
 * The platform owner's view of everyone who has an account: how they registered, what they own and may open, who invited them and
 * whom they invited, their bonus points; and the means to block an account, set a workspace's plan and change the points.
 * Their clients and projects are not shown here: only the account and the access around it.
 */
export function AdminPanel() {
  const t = useTranslations("admin");
  const tr = useTranslations("roles");
  const locale = useLocale();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams({ page: String(page), ...(q.trim() ? { q: q.trim() } : {}) });
  const list = useQuery({ queryKey: ["admin-users", params.toString()], placeholderData: (p) => p, queryFn: () => api.get<List>(`/api/v1/admin/users?${params}`) });
  // Sign-in links that could not be sent are the one thing the owner must hear about at once: nobody new can come in.
  const setup = useQuery({ queryKey: ["platform-setup"], staleTime: 30_000, queryFn: () => api.get<{ mailFailures?: { count: number; last: { kind: string; detail: string | null; at: string } | null } }>("/api/v1/admin/setup") });
  const summary = useQuery({ queryKey: ["admin-summary"], staleTime: 60_000, queryFn: () => api.get<Summary>("/api/v1/admin/summary") });
  const detail = useQuery({ queryKey: ["admin-user", open], enabled: !!open, queryFn: () => api.get<Detail>(`/api/v1/admin/users/${open}`) });
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }) : "—");

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin-users"] });
    void qc.invalidateQueries({ queryKey: ["admin-user"] });
  };
  // A dangerous act refused for want of the code from the mailbox: say so and open the box for it.
  const [needStep, setNeedStep] = useState(0);
  const fail = (e: unknown) => {
    if (e instanceof ApiFailure && e.code === "step_up_required") {
      setNeedStep((n) => n + 1);
      setError(t("stepUpNeeded"));
      return;
    }
    setError(e instanceof ApiFailure ? e.message : t("error"));
  };
  const suspend = useMutation({ mutationFn: (v: { id: string; suspended: boolean }) => api.post(`/api/v1/admin/users/${v.id}/suspend`, { suspended: v.suspended }), onSuccess: () => (setError(null), refresh()), onError: fail });
  const role = useMutation({ mutationFn: (v: { id: string; userId: string; role?: string; crmLevel?: string }) => api.patch(`/api/v1/admin/workspaces/${v.id}/members/${v.userId}`, { role: v.role, crmLevel: v.crmLevel }), onSuccess: () => (setError(null), refresh()), onError: fail });
  const [eraseText, setEraseText] = useState("");
  const [erasing, setErasing] = useState(false);
  const erase = useMutation({
    mutationFn: (v: { id: string; confirmEmail: string }) => api.post(`/api/v1/admin/users/${v.id}/erase`, { confirmEmail: v.confirmEmail }),
    onSuccess: () => (setError(null), setErasing(false), setEraseText(""), setOpen(null), refresh()),
    onError: fail,
  });
  const paypalSync = useMutation({ mutationFn: (id: string) => api.post(`/api/v1/admin/users/${id}/paypal-sync`), onSuccess: () => (setError(null), refresh()), onError: fail });
  const [freeUntil, setFreeUntil] = useState("");
  const [freeNote, setFreeNote] = useState("");
  const [extendUntil, setExtendUntil] = useState("");
  const accessAct = useMutation({
    mutationFn: (v: { id: string; body: { action: "free" | "extend" | "unfree"; until?: string | null; note?: string } }) => api.post(`/api/v1/admin/users/${v.id}/access`, v.body),
    onSuccess: () => (setError(null), setFreeUntil(""), setFreeNote(""), setExtendUntil(""), refresh()),
    onError: fail,
  });
  const plan = useMutation({ mutationFn: (v: { id: string; plan: Plan }) => api.patch(`/api/v1/admin/workspaces/${v.id}`, { plan: v.plan }), onSuccess: () => (setError(null), refresh()), onError: fail });
  const recompute = useMutation({ mutationFn: () => api.post<{ checked: number; changed: number }>("/api/v1/admin/plans/recompute"), onSuccess: (r) => (setError(null), setRecomputed(t("recomputed", { n: r.changed, total: r.checked })), refresh()), onError: fail });
  const [recomputed, setRecomputed] = useState<string | null>(null);
  const recalcTemps = useMutation({ mutationFn: () => api.post<{ checked: number; changed: number }>("/api/v1/admin/temperatures/recompute"), onSuccess: (r) => (setError(null), setRecomputed(t("temperaturesRecomputed", { changed: r.changed, checked: r.checked }))), onError: fail });
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const bonus = useMutation({
    mutationFn: (v: { id: string; points: number; note: string }) => api.post(`/api/v1/admin/users/${v.id}/bonus`, { points: v.points, note: v.note || undefined }),
    onSuccess: () => (setError(null), setPoints(""), setNote(""), refresh()),
    onError: fail,
  });

  const d = detail.data;
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4 md:p-6" data-testid="admin-panel">
      <header className="flex flex-wrap items-center gap-3">
        <ShieldCheck className="size-6 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Link href="/admin/setup" className="inline-flex h-9 items-center rounded-md border border-border bg-card px-3 text-sm hover:border-primary hover:text-primary" data-testid="admin-setup-link">
          {t("setupLink")}
        </Link>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input className="w-64 pl-8" placeholder={t("search")} aria-label={t("search")} value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} data-testid="admin-search" />
        </div>
      </header>
      <StepUp prompt={needStep} />
      {setup.data?.mailFailures && setup.data.mailFailures.count > 0 && (
        <p role="alert" className="rounded-xl border border-danger bg-danger/10 p-3 text-sm" data-testid="admin-mail-alert">
          {t("mailAlert", { n: setup.data.mailFailures.count })}{" "}
          <Link href="/admin/setup" className="font-medium underline">
            {t("mailAlertLink")}
          </Link>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {summary.data && (
        <section aria-label={t("summaryTitle")} className="rounded-xl border border-border bg-card p-4" data-testid="admin-summary">
          <h2 className="mb-3 text-sm font-medium">{t("summaryTitle")}</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
            {(
              [
                ["total", t("summaryTotal"), String(summary.data.total), t("summaryTotalHint")],
                ["new", t("summaryNew"), `${summary.data.registered.today} / ${summary.data.registered.week} / ${summary.data.registered.month}`, null],
                ["active", t("summaryActive"), `${summary.data.active.week} / ${summary.data.active.month}`, t("summaryActiveHint")],
                ["invited", t("summaryInvited"), String(summary.data.invited), null],
                ["alone", t("summaryAlone"), String(summary.data.cameAlone), null],
                ["noteam", t("summaryNoTeam"), String(summary.data.alone), t("summaryNoTeamHint")],
                ["blocked", t("summaryBlocked"), String(summary.data.suspended), null],
                ["leaving", t("summaryLeaving"), String(summary.data.leaving), null],
              ] as const
            ).map(([key, label, value, hint]) => (
              <div key={key} className="min-w-0" title={hint ?? undefined} data-testid={`admin-summary-${key}`}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {list.data && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-sm" data-testid="admin-paid-mode">
          <span className="font-medium">{t("paidPlans")}:</span>
          <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", list.data.mode === "on" ? "bg-[var(--health-green)]/15 text-[var(--health-green)]" : list.data.mode === "preview" ? "bg-[var(--health-yellow)]/20" : "bg-muted")} data-testid="admin-mode">
            {t(`mode_${list.data.mode}`)}
          </span>
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{t(`modeHint_${list.data.mode}`)}</span>
          <Button type="button" variant="outline" size="sm" disabled={recompute.isPending} onClick={() => recompute.mutate()} data-testid="admin-recompute">
            {t("recompute")}
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={recalcTemps.isPending} onClick={() => recalcTemps.mutate()} data-testid="admin-recalc-temperatures">
            {t("recomputeTemperatures")}
          </Button>
          {recomputed && (
            <span role="status" className="w-full text-xs text-muted-foreground">
              {recomputed}
            </span>
          )}
        </div>
      )}

      <div className={cn("grid gap-4", open && "lg:grid-cols-[1fr_26rem]")}>
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-left text-sm" data-testid="admin-users">
            <thead className="text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">{t("user")}</th>
                <th className="px-3 py-3 font-medium">{t("registered")}</th>
                <th className="px-3 py-3 font-medium">{t("invitedBy")}</th>
                <th className="px-3 py-3 font-medium">{t("accessCol")}</th>
                <th className="px-3 py-3 font-medium">{t("workspaces")}</th>
                <th className="px-3 py-3 text-right font-medium">{t("invitedN")}</th>
                <th className="px-3 py-3 text-right font-medium">{t("points")}</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((u) => (
                <tr key={u.id} onClick={() => setOpen(u.id)} data-testid="admin-row" className={cn("cursor-pointer border-t border-border hover:bg-muted/40", open === u.id && "bg-primary/5", u.suspended && "opacity-60")}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} email={u.email} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-medium">
                          <span className="truncate">{u.name ?? u.email}</span>
                          {u.isSuperAdmin && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-primary" title={t("platformOwnerHint")}>{t("platformOwner")}</span>}
                          {u.suspended && <span className="rounded-full bg-[var(--health-red)]/15 px-2 py-0.5 text-[11px] text-[var(--health-red)]">{t("suspended")}</span>}
                          {(u.teamAccess === "chain" || u.teamAccess === "on") && (
                            <span className="rounded-full bg-[var(--health-green)]/15 px-2 py-0.5 text-[11px] text-[var(--health-green)]" title={t("teamBadgeHint")} data-testid="admin-team-badge">
                              {t("teamBadge")}
                            </span>
                          )}
                        </div>
                        {u.name && <div className="truncate text-xs text-muted-foreground">{u.email}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{day(u.createdAt)}</td>
                  <td className="px-3 py-2.5 text-muted-foreground">{u.invitedBy ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2.5" data-testid="admin-access-cell">
                    {u.access ? (
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px]", u.access.status === "blocked" ? "bg-[var(--health-red)]/15 text-[var(--health-red)]" : u.access.status === "trial" || u.access.status === "grace" ? "bg-[var(--health-yellow)]/25" : "bg-[var(--health-green)]/15 text-[var(--health-green)]")}>
                        {t(`accessStatus.${u.access.status}`)}
                        {u.access.until ? ` · ${day(u.access.until)}` : ""}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5">{u.workspaces.length ? u.workspaces.map((w) => `${w.name} · ${w.plan}`).join(", ") : <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{u.invitedCount}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{u.points}</td>
                </tr>
              ))}
              {list.data?.items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    {t("none")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
            <span>{t("total", { n: list.data?.total ?? 0 })}</span>
            <span className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ‹
              </Button>
              {page} / {pages}
              <Button type="button" variant="ghost" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                ›
              </Button>
            </span>
          </div>
        </div>

        {open && (
          <aside className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4" data-testid="admin-detail">
            {!d ? (
              <p className="text-sm text-muted-foreground">{t("loading")}</p>
            ) : (
              <>
                <div className="flex items-start gap-3">
                  <Avatar name={d.name} email={d.email} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-semibold">{d.name ?? d.email}</div>
                    <div className="truncate text-sm text-muted-foreground">{d.email}</div>
                  </div>
                  <button type="button" aria-label={t("close")} className="rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => setOpen(null)}>
                    <X className="size-4" />
                  </button>
                </div>

                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="admin-registration">
                  <dt className="text-muted-foreground">{t("registered")}</dt>
                  <dd>{day(d.createdAt)}</dd>
                  <dt className="text-muted-foreground">{t("terms")}</dt>
                  <dd>{day(d.termsAcceptedAt)}</dd>
                  <dt className="text-muted-foreground">{t("name")}</dt>
                  <dd>{[d.firstName, d.lastName].filter(Boolean).join(" ") || "—"}</dd>
                  <dt className="text-muted-foreground">{t("phone")}</dt>
                  <dd>{d.phone ?? "—"}</dd>
                  <dt className="text-muted-foreground">Telegram</dt>
                  <dd>{d.telegram ? `@${d.telegram}` : "—"}</dd>
                  <dt className="text-muted-foreground">{t("language")}</dt>
                  <dd>
                    {d.locale} · {d.timezone}
                  </dd>
                  <dt className="text-muted-foreground">{t("invitedBy")}</dt>
                  <dd>{d.invitedBy?.name ?? "—"}</dd>
                </dl>

                {!d.isSuperAdmin && !d.access.exempt && (
                  <section className="flex flex-col gap-2 rounded-xl border border-border p-3" data-testid="admin-access">
                    <h3 className="text-sm font-medium">{t("accessTitle")}</h3>
                    <p className="text-sm" data-testid="admin-access-state">
                      {t(`accessStatus.${d.access.status}`)}
                      {d.access.until ? ` · ${t("accessUntil", { date: day(d.access.until) })}` : ""}
                    </p>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                      <dt>{t("accessSource")}</dt>
                      <dd>{t(`accessSources.${d.access.status === "free_admin" ? "admin" : d.access.status === "free_owner_invite" ? "owner_invite" : d.access.status === "active" ? "subscription" : d.access.status === "bonus" ? "bonus" : d.access.status === "grace" ? "grace" : d.access.status === "trial" ? "trial" : "none"}`)}</dd>
                      <dt>{t("accessTrial")}</dt>
                      <dd>{day(d.access.trialEndsAt)}</dd>
                      <dt>{t("accessPaid")}</dt>
                      <dd>{day(d.access.paidUntil)}</dd>
                      {d.access.freeNote && (
                        <>
                          <dt>{t("accessNote")}</dt>
                          <dd>{d.access.freeNote}</dd>
                        </>
                      )}
                    </dl>
                    {d.access.paypalSubscriptionId && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span data-testid="admin-paypal-state">PayPal: {d.access.paypalStatus ?? "—"}</span>
                        <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={paypalSync.isPending} onClick={() => paypalSync.mutate(d.id)} data-testid="admin-paypal-sync">
                          {t("accessPaypalSync")}
                        </Button>
                      </div>
                    )}
                    {!d.access.applies && <p className="text-xs text-muted-foreground">{t("accessNotApplied")}</p>}
                    <div className="flex flex-col gap-2 border-t border-border pt-2">
                      <label className="text-xs text-muted-foreground">{t("accessFreeUntil")}</label>
                      <Input type="date" value={freeUntil} onChange={(e) => setFreeUntil(e.target.value)} aria-label={t("accessFreeUntil")} data-testid="admin-free-until" />
                      <Input value={freeNote} onChange={(e) => setFreeNote(e.target.value)} placeholder={t("accessNotePlaceholder")} aria-label={t("accessNotePlaceholder")} maxLength={300} data-testid="admin-free-note" />
                      <Button type="button" size="sm" className="min-h-10" disabled={accessAct.isPending || freeNote.trim().length < 3} onClick={() => accessAct.mutate({ id: d.id, body: { action: "free", until: freeUntil ? new Date(`${freeUntil}T23:59:59`).toISOString() : null, note: freeNote.trim() } })} data-testid="admin-make-free">
                        {t("accessMakeFree")}
                      </Button>
                    </div>
                    <div className="flex flex-col gap-2 border-t border-border pt-2">
                      <label className="text-xs text-muted-foreground">{t("accessExtendTo")}</label>
                      <Input type="date" value={extendUntil} onChange={(e) => setExtendUntil(e.target.value)} aria-label={t("accessExtendTo")} data-testid="admin-extend-until" />
                      <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={accessAct.isPending || !extendUntil} onClick={() => accessAct.mutate({ id: d.id, body: { action: "extend", until: new Date(`${extendUntil}T23:59:59`).toISOString() } })} data-testid="admin-extend">
                        {t("accessExtend")}
                      </Button>
                    </div>
                    {d.access.freeKind && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="min-h-10"
                        disabled={accessAct.isPending}
                        onClick={() => window.confirm(t("accessUnfreeConfirm", { name: d.name ?? d.email })) && accessAct.mutate({ id: d.id, body: { action: "unfree" } })}
                        data-testid="admin-unfree"
                      >
                        {t("accessUnfree")}
                      </Button>
                    )}
                  </section>
                )}

                <section>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("access")}</h3>
                  {d.workspaces.length === 0 && <p className="text-sm text-muted-foreground">{t("noWorkspaces")}</p>}
                  <ul className="flex flex-col gap-2">
                    {d.workspaces.map((w) => (
                      <li key={w.id} className="rounded-xl border border-border p-2.5 text-sm" data-testid="admin-workspace">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-medium">{w.name}</span>
                          {w.role === "OWNER" ? (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-xs" title={t("workspaceOwnerHint")}>{t("workspaceOwner")}</span>
                          ) : (
                            <select className="h-8 rounded-md border border-border bg-card px-2 text-sm" value={w.role} disabled={role.isPending} aria-label={`${t("role")}: ${w.name}`} data-testid="admin-role" onChange={(e) => role.mutate({ id: w.id, userId: d.id, role: e.target.value })}>
                              {["ADMIN", "MEMBER", "GUEST", "CLIENT"].map((r) => (
                                <option key={r} value={r}>
                                  {tr(r)}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {t("members", { n: w.members })}
                          {w.contacts !== null && ` · ${t("people", { n: w.contacts })}`} · CRM: {w.crm}
                        </div>
                        {(w.role === "MEMBER" || w.role === "GUEST") && (
                          <label className="mt-2 flex items-center gap-2 text-xs">
                            {t("crmLevel")}
                            <select className="h-8 rounded-md border border-border bg-card px-2 text-sm" value={w.crm} disabled={role.isPending} data-testid="admin-crm" onChange={(e) => role.mutate({ id: w.id, userId: d.id, crmLevel: e.target.value })}>
                              {["NONE", "OWN", "TEAM", "ALL"].map((l) => (
                                <option key={l} value={l}>
                                  {l}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {w.role === "OWNER" && (
                          <label className="mt-2 flex items-center gap-2 text-xs">
                            {t("plan")}
                            <select className="h-8 rounded-md border border-border bg-card px-2 text-sm" value={w.plan} disabled={plan.isPending} data-testid="admin-plan" onChange={(e) => plan.mutate({ id: w.id, plan: e.target.value as Plan })}>
                              <option value="FREE">FREE</option>
                              <option value="PRO">PRO</option>
                              <option value="ENTERPRISE">ENTERPRISE</option>
                            </select>
                          </label>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>

                <section>
                  <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <Gift className="size-3.5" aria-hidden />
                    {t("bonus")}: <span className="text-foreground" data-testid="admin-points">{d.points}</span>
                  </h3>
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const n = Number(points);
                      if (Number.isInteger(n) && n !== 0) bonus.mutate({ id: d.id, points: n, note });
                    }}
                  >
                    <Input className="w-24" type="number" step={1} placeholder="+5 / -1" aria-label={t("points")} value={points} onChange={(e) => setPoints(e.target.value)} data-testid="admin-bonus-points" />
                    <Input className="min-w-0 flex-1" placeholder={t("note")} aria-label={t("note")} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
                    <Button type="submit" size="sm" variant="outline" disabled={bonus.isPending || !points} data-testid="admin-bonus-add">
                      {t("change")}
                    </Button>
                  </form>
                  {d.pointsLog.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs text-muted-foreground">
                      {d.pointsLog.slice(0, 5).map((p) => (
                        <li key={p.id}>
                          {day(p.at)} · {p.points > 0 ? "+" : ""}
                          {p.points} · {p.reason === "invite" ? t("reasonInvite") : (p.note ?? t("reasonAdjust"))}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {d.invited.length > 0 && (
                  <section>
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("invitedList", { n: d.invited.length })}</h3>
                    <ul className="flex flex-col gap-0.5 text-sm">
                      {d.invited.map((i) => (
                        <li key={i.id}>
                          <button type="button" className="hover:underline" onClick={() => setOpen(i.id)}>
                            {i.name}
                          </button>
                          <span className="text-xs text-muted-foreground"> · {day(i.at)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {d.actions.length > 0 && (
                  <section>
                    <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("history")}</h3>
                    <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                      {d.actions.map((a) => (
                        <li key={a.id}>
                          {day(a.at)} · {a.action}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {!d.isSuperAdmin && (
                  <div className="border-t border-border pt-3">
                    {d.suspendedAt ? (
                      <Button type="button" variant="outline" onClick={() => suspend.mutate({ id: d.id, suspended: false })} disabled={suspend.isPending} data-testid="admin-restore">
                        <CheckCircle2 className="size-4" aria-hidden />
                        {t("restore")}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="danger"
                        disabled={suspend.isPending}
                        data-testid="admin-suspend"
                        onClick={() => {
                          if (window.confirm(t("suspendConfirm", { name: d.name ?? d.email }))) suspend.mutate({ id: d.id, suspended: true });
                        }}
                      >
                        <Ban className="size-4" aria-hidden />
                        {t("suspend")}
                      </Button>
                    )}
                    <p className="mt-1.5 text-xs text-muted-foreground">{d.suspendedAt ? t("suspendedNote", { date: day(d.suspendedAt) }) : t("suspendNote")}</p>

                    {!erasing ? (
                      <Button type="button" variant="outline" className="mt-4 text-[var(--health-red)]" onClick={() => setErasing(true)} data-testid="admin-erase">
                        <Trash2 className="size-4" aria-hidden />
                        {t("erase")}
                      </Button>
                    ) : (
                      <div className="mt-4 flex flex-col gap-2 rounded-xl border border-[var(--health-red)]/50 p-3" data-testid="admin-erase-box">
                        <p className="text-sm font-medium">{t("eraseTitle")}</p>
                        <p className="text-xs text-muted-foreground">{t("eraseHint")}</p>
                        <Input value={eraseText} onChange={(e) => setEraseText(e.target.value)} placeholder={d.email} aria-label={t("eraseType")} data-testid="admin-erase-email" />
                        <div className="flex gap-2">
                          <Button type="button" variant="danger" disabled={erase.isPending || eraseText.trim().toLowerCase() !== d.email.toLowerCase()} onClick={() => erase.mutate({ id: d.id, confirmEmail: eraseText })} data-testid="admin-erase-confirm">
                            {t("eraseConfirm")}
                          </Button>
                          <Button type="button" variant="ghost" onClick={() => (setErasing(false), setEraseText(""))}>
                            {t("cancel")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
