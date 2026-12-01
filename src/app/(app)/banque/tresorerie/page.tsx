import type { Metadata } from "next";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { VAT_REGIMES } from "@/lib/bank/cash-rules";
import { CASH_HORIZONS, cashAlertsOf, cashPosition, type DueItem } from "@/lib/services/cash-position";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, EmptyState, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { cashSettingsAction } from "../actions";
import { TreasuryChart } from "../chart";

export const metadata: Metadata = { title: "Prévision et échéances" };
const day = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
const fr = (iso: string) => iso.split("-").reverse().join("/");
const eur = (v: string) => formatEUR(Money.of(v));
const sel = "h-11 w-full rounded-[10px] border border-border px-3 text-sm text-fg lg:h-9";
const KIND: Record<DueItem["kind"], { label: string; tone: "neutral" | "info" | "warning" | "success" }> = {
  fournisseur: { label: "Fournisseur", tone: "neutral" }, client: { label: "Client", tone: "success" }, tva: { label: "TVA", tone: "warning" }, prevu: { label: "Prévu", tone: "info" },
};

export default async function CashForecastPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const horizon = (CASH_HORIZONS as readonly number[]).includes(Number(sp.h)) ? Number(sp.h) : 30;
  const today = todayParis();
  const manage = hasPermission(s.ctx.role, "bank.manage");
  const p = await cashPosition(s.ctx, est.id, today, horizon);
  const alerts = cashAlertsOf(p, est.id);
  const pill = (on: boolean) => `inline-flex h-11 items-center rounded-[10px] border px-3 text-sm lg:h-9 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`;

  return (
    <>
      <PageHeader eyebrow="ALTAIR Banque" title="Prévision et échéances"
        description={`${p.establishment} · ${p.connected ? "lu automatiquement dans Pennylane (lecture seule)" : "Pennylane non connecté"}${p.pennylane.lastSyncAt ? ` · dernière lecture le ${fr(p.pennylane.lastSyncAt.toISOString().slice(0, 10))}` : ""}`}
        actions={<div className="flex flex-wrap items-end gap-2">
          <EstablishmentPicker action="/banque/tresorerie" establishments={scope.establishments} selected={est.id} />
          <Link href={`/banque/pennylane?e=${est.id}`} className="inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm lg:h-10"><RefreshCw className="h-4 w-4" aria-hidden />{p.connected ? "Synchroniser Pennylane" : "Connecter Pennylane"}</Link>
        </div>} />

      {p.warnings.map((w) => <div key={w} className="mb-3"><Alert tone="warning" title={w} /></div>)}
      {alerts.filter((a) => a.severity === "danger").map((a) => <div key={a.title} className="mb-3"><Alert tone="danger" title={a.title}>{a.detail}</Alert></div>)}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {CASH_HORIZONS.map((h) => <Link key={h} href={`/banque/tresorerie?${new URLSearchParams({ e: est.id, h: String(h) })}`} className={pill(h === horizon)}>{h} jours</Link>)}
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <FigureCard figure={p.figures.balance} emphasis />
        <FigureCard figure={p.figures.end} />
        <FigureCard figure={p.figures.low} />
        <FigureCard figure={p.figures.payables} />
        <FigureCard figure={p.figures.receivables} />
        <FigureCard figure={p.figures.vat} />
      </div>

      {p.series.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-1 text-[15px] font-semibold text-fg">Solde prévu sur {horizon} jours</h2>
          <p className="mb-3 text-xs text-muted">Prévision, pas un résultat comptable : solde actuel + factures à payer et à encaisser à leur échéance + flux prévus + TVA estimée{p.salesTotal ? ` + ${eur(p.salesTotal)} d'encaissements de ventes estimés` : ""}. {p.salesNote}</p>
          <TreasuryChart series={p.series} threshold={p.threshold} />
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-2 text-[15px] font-semibold text-fg">Échéancier <span className="text-sm font-normal text-muted">({p.due.length})</span></h2>
          {p.due.length ? <ul className="divide-y divide-border text-sm">{p.due.slice(0, 60).map((d, k) => (
            <li key={`${d.kind}-${d.ref ?? k}-${d.date}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5">
              <span className={`shrink-0 text-xs sm:w-24 ${d.overdue ? "font-semibold text-warning" : "text-muted"}`}>{d.overdue ? `En retard (${fr(d.date)})` : day(d.date)}</span>
              <Badge tone={KIND[d.kind].tone}>{KIND[d.kind].label}</Badge>
              <span className="min-w-0 max-sm:order-first max-sm:basis-full max-sm:font-medium sm:flex-1 sm:truncate" title={`${d.label} · source : ${d.source}${d.estimated ? " · date ou montant estimé" : ""}`}>{d.label}{d.estimated && <span className="text-xs text-muted"> · estimé</span>}</span>
              <span className={`num font-medium max-sm:ml-auto ${Money.of(d.amount).isNegative() ? "" : "text-success"}`}>{eur(d.amount)}</span>
            </li>
          ))}</ul> : <p className="text-sm text-muted">Aucune échéance sur la période.</p>}
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-2 text-[15px] font-semibold text-fg">Comptes</h2>
          {p.accounts.length ? <ul className="divide-y divide-border text-sm">{p.accounts.map((a, k) => (
            <li key={k} className="flex items-center justify-between gap-2 py-2.5">
              <span><span className="font-medium">{a.name}</span><span className="block text-xs text-muted">{a.source}{a.currency && a.currency !== "EUR" ? ` · ${a.currency}` : ""}</span></span>
              <span className="num text-base font-semibold">{a.balance === null ? "Donnée manquante" : eur(a.balance)}</span>
            </li>
          ))}</ul> : <p className="text-sm text-muted">Donnée manquante : aucun compte lu dans Pennylane ni ajouté dans ALTAIR.</p>}

          <h2 className="mb-2 mt-5 text-[15px] font-semibold text-fg">TVA estimée</h2>
          {p.vat.length ? <ul className="divide-y divide-border text-sm">{p.vat.map((v) => (
            <li key={v.dueDate} className="py-2">
              <div className="flex items-center justify-between gap-2"><span>{fr(v.period.from)} → {fr(v.period.to)} · échéance {fr(v.dueDate)}</span><span className="num font-semibold">{v.net === null ? "Donnée manquante" : eur(v.net)}</span></div>
              <p className="text-xs text-muted">Collectée {v.collected === null ? "inconnue" : eur(v.collected)} · déductible {v.deductible === null ? "inconnue" : eur(v.deductible)}{v.warnings.length ? ` · ${v.warnings.join(" ")}` : ""}</p>
            </li>
          ))}</ul> : <p className="text-sm text-muted">{p.settings.vatRegime ? "Aucune échéance de TVA sur la période." : "Régime de TVA non renseigné (réglages ci-dessous)."}</p>}
          <p className="mt-2 text-xs text-muted">Estimation ALTAIR : la déclaration et le montant officiels restent ceux de Pennylane ou de votre expert-comptable.</p>
        </Card>

        <Card className="min-w-0 xl:col-span-2">
          <h2 className="mb-1 text-[15px] font-semibold text-fg">Transactions Pennylane des 90 derniers jours</h2>
          <p className="mb-2 text-xs text-muted">{p.txStats.total} transaction(s) · {p.txStats.classified} classée(s) automatiquement · {p.txStats.matched} rapprochée(s) d&apos;une facture ou d&apos;une journée de ventes. Classement : catégorie posée dans Pennylane, sinon <Link href={`/banque/comptes?e=${est.id}`} className="text-accent hover:underline">vos règles</Link>. Rien n&apos;est modifié dans Pennylane.</p>
          {p.txs.length ? <div className="overflow-x-auto"><table className={`${tableClass} min-w-[640px]`}>
            <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 pr-2 font-medium">Date</th><th className="pr-2 font-medium">Libellé</th><th className="pr-2 font-medium">Catégorie</th><th className="pr-2 font-medium">Rapprochement</th><th className="text-right font-medium">Montant</th></tr></thead>
            <tbody className="divide-y divide-border">{p.txs.slice(0, 80).map((t) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap py-2 pr-2 text-xs text-muted">{fr(t.date)}</td>
                <td className="max-w-[260px] truncate pr-2" title={t.label ?? ""}>{t.label ?? "—"}{t.account && <span className="block text-xs text-muted">{t.account}</span>}</td>
                <td className={`pr-2 text-xs ${t.category ? "" : "text-warning"}`}>{bankCategoryLabel(t.category)}{t.categorySource === "pennylane" && <span className="text-muted"> · Pennylane</span>}</td>
                <td className="pr-2 text-xs">{t.match?.kind === "invoice" ? <>{t.match.invoice.label}{t.match.confidence === "probable" && <Badge tone="warning" className="ml-1">probable</Badge>}</>
                  : t.match?.kind === "sales" ? <>Ventes {t.match.method === "card" ? "carte" : "espèces"} du {fr(t.match.date)} ({eur(t.match.expected)}){t.match.confidence === "probable" && <Badge tone="warning" className="ml-1">commission ?</Badge>}</>
                  : <span className="text-muted">—</span>}</td>
                <td className={`num text-right font-medium ${Money.of(t.amount).isNegative() ? "" : "text-success"}`}>{eur(t.amount)}</td>
              </tr>
            ))}</tbody>
          </table></div> : <p className="text-sm text-muted">{p.connected ? "Aucune transaction lue (droit « Transactions » manquant sur le jeton ?)." : "Connectez Pennylane pour lire les transactions."}</p>}
        </Card>

        {manage && (
          <Card className="min-w-0">
            <h2 className="mb-1 text-[15px] font-semibold text-fg">Réglages</h2>
            <p className="mb-3 text-xs text-muted">Seule information à donner une fois : le régime de TVA et son jour d&apos;échéance dépendent de votre dossier, ALTAIR ne les devine pas. Demandez-les à votre expert-comptable.</p>
            <ActionForm action={cashSettingsAction} hidden={{ establishmentId: est.id }} submit="Enregistrer">
              <div><Label htmlFor="c-reg">Déclaration de TVA</Label>
                <select id="c-reg" name="vatRegime" defaultValue={p.settings.vatRegime ?? ""} className={sel}><option value="">Non renseignée</option>{VAT_REGIMES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</select></div>
              <div><Label htmlFor="c-day">Jour de paiement de la TVA (mois suivant la période)</Label><Input id="c-day" name="vatDueDay" inputMode="numeric" defaultValue={p.settings.vatDueDay ?? ""} placeholder="ex. 19" /></div>
              <div><Label htmlFor="c-thr">Seuil d&apos;alerte du solde (€)</Label><Input id="c-thr" name="alertThreshold" inputMode="decimal" defaultValue={p.settings.alertThreshold ? Money.of(p.settings.alertThreshold).toFixed() : ""} placeholder="ex. 5000" /></div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
