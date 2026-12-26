import { KeptSelect } from "@/components/ui/kept-select";
import { PHONE_ROWS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { RefreshCw, Upload } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, allMissing, formatEUR } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { VAT_REGIMES } from "@/lib/bank/cash-rules";
import { CASH_HORIZONS, cashPosition } from "@/lib/services/finance/cash-position";
import { cashAlertsOf } from "@/lib/services/finance/cash-position-alertes";
import type { DueItem } from "@/lib/services/finance/cash-position-commun";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { cashSettingsAction } from "./actions";
import { TreasuryChart } from "./chart";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import { dateFr } from "@/lib/format/premier-du-mois";

const day = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
const fr = (iso: string) => iso.split("-").reverse().join("/");
const eur = (v: string) => formatEUR(Money.of(v));
const sel = "h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-10";
const KIND: Record<DueItem["kind"], { label: string; tone: "neutral" | "info" | "warning" | "success" }> = {
  fournisseur: { label: "Fournisseur", tone: "neutral" },
  client: { label: "Client", tone: "success" },
  tva: { label: "TVA", tone: "warning" },
  prevu: { label: "Prévu", tone: "info" },
  habituel: { label: "Habituel", tone: "neutral" },
};

/**
 * Trésorerie unique (audit Finance F-01, v0.459) : solde, échéancier, TVA et transactions lus dans Pennylane.
 * Les relevés importés ne servent plus qu'en secours, pour un établissement sans Pennylane.
 */
export async function CashView({
  ctx,
  sp,
  establishments,
  est,
  today,
}: {
  ctx: AccessContext;
  sp: Record<string, string | string[] | undefined>;
  establishments: { id: string; name: string }[];
  est: { id: string; name: string };
  today: string;
}) {
  const horizon = (CASH_HORIZONS as readonly number[]).includes(Number(sp.h)) ? Number(sp.h) : 30;
  const manage = hasPermission(ctx, "bank.manage");
  const p = await cashPosition(ctx, est.id, today, horizon);
  const alerts = cashAlertsOf(p, est.id);
  const pill = (on: boolean) =>
    `inline-flex h-11 items-center rounded-btn border px-3 text-sm lg:h-10 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`;

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Trésorerie"
        meta={`${p.establishment} · ${p.connected ? "lu automatiquement dans Pennylane" : "Pennylane non connecté"}${p.pennylane.lastSyncAt ? ` · dernière lecture le ${fr(todayParis(p.pennylane.lastSyncAt))}` : ""}`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker action="/banque" establishments={establishments} selected={est.id} />
            <Link
              href={`/banque/pennylane?e=${est.id}`}
              className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm lg:h-10"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              {p.connected ? "Relire Pennylane" : "Connecter Pennylane"}
            </Link>
            {!p.connected && manage && (
              <Link
                href={`/banque/import?e=${est.id}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4 text-sm lg:h-10"
              >
                <Upload className="h-4 w-4" aria-hidden />
                Importer un relevé
              </Link>
            )}
          </div>
        }
      />

      {p.warnings.map((w) => (
        <div key={w} className="mb-3">
          <Alert tone="warning" title={w} />
        </div>
      ))}
      {alerts
        .filter((a) => a.severity === "danger")
        .map((a) => (
          <div key={a.title} className="mb-3">
            <Alert tone="danger" title={a.title}>
              {a.detail}
            </Alert>
          </div>
        ))}

      {/* Rien de lu ni d'importé : l'encadré du haut dit quoi faire, six cartes vides n'ajoutent rien (C19-229). */}
      {(p.connected || !allMissing(Object.values(p.figures))) && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {CASH_HORIZONS.map((h) => (
              <Link
                key={h}
                href={`/banque?${new URLSearchParams({ e: est.id, h: String(h) })}`}
                className={pill(h === horizon)}
              >
                {h} jours
              </Link>
            ))}
          </div>

          <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
            <h2 className="sr-only">Chiffres clés</h2>

            <FigureCard compact figure={p.figures.balance} emphasis />
            <FigureCard compact figure={p.figures.end} />
            <FigureCard compact figure={p.figures.low} />
            <FigureCard compact figure={p.figures.payables} />
            <FigureCard compact figure={p.figures.receivables} />
            <FigureCard compact figure={p.figures.vat} />
          </div>
        </>
      )}

      {p.series.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-1 text-lead font-semibold text-fg">Solde prévu sur {horizon} jours</h2>
          <p className="mb-3 text-xs text-muted">
            Prévision, pas un résultat comptable : solde actuel + factures à payer et à encaisser à leur échéance + flux
            prévus + TVA estimée{p.salesTotal ? ` + ${eur(p.salesTotal)} d'encaissements de ventes estimés` : ""}.{" "}
            {p.totals.habitual &&
              `Sorties habituelles déduites (salaires, cotisations, loyer, achats à venir…) : ${eur(Money.of(p.totals.habitual).negate().toFixed())}. `}
            {p.salesNote}
          </p>
          {p.missingOutflows.length > 0 && (
            <div className="mb-3" data-missing-outflows>
              <Alert tone="warning" title="Solde prévu trop optimiste">
                Les ventes à venir sont comptées, mais pas ces sorties : {p.missingOutflows.join(", ")}. ALTAIR ne les
                reconnaît ni dans la banque ni dans vos prévisions.{" "}
                <Link
                  href={`/banque/previsions?e=${est.id}`}
                  className="font-medium text-accent underline underline-offset-2"
                >
                  Les ajouter dans Flux prévus
                </Link>
              </Alert>
            </div>
          )}
          {p.planNotes.length > 0 && (
            <div className="mb-3" data-plan-notes>
              <Alert tone="info" title="Flux prévus et sorties habituelles">
                <ul className="space-y-1">
                  {p.planNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
                <Link
                  href={`/banque/previsions?e=${est.id}`}
                  className="font-medium text-accent underline underline-offset-2"
                >
                  Voir les flux prévus
                </Link>
              </Alert>
            </div>
          )}
          <TreasuryChart series={p.series} threshold={p.threshold} />
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card id="echeancier" className="min-w-0 scroll-mt-20">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Échéancier <span className="text-sm font-normal text-muted">({p.due.length})</span>
          </h2>
          {p.due.length ? (
            <ul className="divide-y divide-border text-sm">
              {p.due.slice(0, 60).map((d, k) => (
                <li
                  key={`${d.kind}-${d.ref ?? k}-${d.date}`}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5"
                >
                  <span
                    className={`shrink-0 text-xs sm:w-24 ${d.overdue ? "font-semibold text-warning" : "text-muted"}`}
                  >
                    {d.overdue ? `En retard (${fr(d.date)})` : day(d.date)}
                  </span>
                  <Badge tone={KIND[d.kind].tone}>{KIND[d.kind].label}</Badge>
                  <span
                    className="min-w-0 max-sm:order-first max-sm:basis-full max-sm:font-medium sm:flex-1 sm:truncate"
                    title={`${d.label} · source : ${d.source}${d.estimated ? " · date ou montant estimé" : ""}`}
                  >
                    {d.label}
                    {d.estimated && <span className="text-xs text-muted"> · estimé</span>}
                  </span>
                  <span
                    className={`num font-medium max-sm:ml-auto ${Money.of(d.amount).isNegative() ? "" : "text-success"}`}
                  >
                    {eur(d.amount)}
                  </span>
                </li>
              ))}
              {p.due.length > 60 && (
                <li className="py-2.5 text-xs text-muted">
                  Les 60 premières échéances sont affichées ; les {p.due.length - 60} suivantes sont comptées dans le
                  solde prévu.
                </li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune échéance sur la période.</p>
          )}
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">Comptes</h2>
          {p.accounts.length ? (
            <ul className="divide-y divide-border text-sm">
              {p.accounts.map((a, k) => (
                <li key={k} className="flex items-center justify-between gap-2 py-2.5">
                  <span>
                    <span className="font-medium">{a.name}</span>
                    <span className="block text-xs text-muted">
                      {a.source}
                      {a.currency && a.currency !== "EUR" ? ` · ${a.currency}` : ""}
                    </span>
                  </span>
                  <span className="num text-base font-semibold">
                    {a.balance === null ? "Donnée manquante" : eur(a.balance)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              Donnée manquante : aucun compte lu dans Pennylane ni ajouté dans ALTAIR.
            </p>
          )}

          <h2 className="mb-2 mt-5 text-lead font-semibold text-fg">TVA estimée</h2>
          {p.vat.length ? (
            <ul className="divide-y divide-border text-sm">
              {p.vat.map((v) => (
                <li key={v.dueDate} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {fr(v.period.from)} → {fr(v.period.to)} · échéance {fr(v.dueDate)}
                    </span>
                    <span className="num font-semibold">{v.net === null ? "Donnée manquante" : eur(v.net)}</span>
                  </div>
                  <p className="text-xs text-muted">
                    Collectée {v.collected === null ? "inconnue" : eur(v.collected)} · déductible{" "}
                    {v.deductible === null ? "inconnue" : eur(v.deductible)}
                    {v.warnings.length ? ` · ${v.warnings.join(" ")}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              {p.settings.vatRegime
                ? "Aucune échéance de TVA sur la période."
                : "Régime de TVA non renseigné (réglages ci-dessous)."}
            </p>
          )}
          <p className="mt-2 text-xs text-muted">
            Estimation ALTAIR : la déclaration et le montant officiels restent ceux de Pennylane ou de votre
            expert-comptable.
          </p>
        </Card>

        <Card className="min-w-0 xl:col-span-2">
          <h2 className="mb-1 text-lead font-semibold text-fg">Transactions Pennylane des 90 derniers jours</h2>
          <p className="mb-2 text-xs text-muted">
            {pluriel(p.txStats.total, "transaction")} · {pluriel(p.txStats.classified, "classée")} automatiquement ·{" "}
            {pluriel(p.txStats.matched, "rapprochée")} d&apos;une facture ou d&apos;une journée de ventes. Classement :
            catégorie posée dans Pennylane, sinon{" "}
            <Link href={`/banque/comptes?e=${est.id}`} className="text-accent hover:underline">
              vos règles
            </Link>
            . Rien n&apos;est modifié dans Pennylane.
          </p>
          {p.txs.length ? (
            <div className="overflow-x-auto">
              {/* Téléphone : une fiche par opération, montant visible sans glisser (audit du 23/12, tour 7). */}
              <table className={`${tableClass} md:min-w-[640px] ${PHONE_ROWS}`}>
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="py-1.5 pr-2 font-medium">Date</th>
                    <th className="pr-2 font-medium">Libellé</th>
                    <th className="pr-2 font-medium">Catégorie</th>
                    <th className="pr-2 font-medium">Rapprochement</th>
                    <th className="text-right font-medium">Montant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {p.txs.slice(0, 80).map((t) => (
                    <tr key={t.id}>
                      <td className="whitespace-nowrap py-2 pr-2 text-xs text-muted" data-label="Date">
                        {fr(t.date)}
                      </td>
                      <td
                        className="max-w-[260px] truncate pr-2 max-md:!block max-md:font-medium"
                        title={t.label ?? ""}
                      >
                        {t.label ?? "—"}
                        {t.account && <span className="block text-xs text-muted">{t.account}</span>}
                      </td>
                      <td
                        className={`pr-2 text-xs max-md:text-right ${t.category ? "" : "text-warning"}`}
                        data-label="Catégorie"
                      >
                        <span>
                          {bankCategoryLabel(t.category)}
                          {t.categorySource === "pennylane" && <span className="text-muted"> · Pennylane</span>}
                        </span>
                      </td>
                      <td className="pr-2 text-xs max-md:text-right" data-label="Rapprochement">
                        <span>
                          {t.match?.kind === "invoice" ? (
                            <>
                              {t.match.invoice.label}
                              {t.match.confidence === "probable" && (
                                <Badge tone="warning" className="ml-1">
                                  probable
                                </Badge>
                              )}
                            </>
                          ) : t.match?.kind === "sales" ? (
                            <>
                              Ventes {t.match.method === "card" ? "carte" : "espèces"} du {fr(t.match.date)} (
                              {eur(t.match.expected)})
                              {t.match.confidence === "probable" && (
                                <Badge tone="warning" className="ml-1">
                                  commission ?
                                </Badge>
                              )}
                            </>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </span>
                      </td>
                      <td
                        className={`num text-right font-medium ${Money.of(t.amount).isNegative() ? "" : "text-success"}`}
                        data-label="Montant"
                      >
                        {eur(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {p.txs.length > 80 && (
                <p className="pt-3 text-xs text-muted">
                  Les 80 plus récentes sont affichées, sur {p.txs.length} lues depuis 90 jours.{" "}
                  <Link href={`/banque/mouvements?e=${est.id}`} className="font-medium text-accent hover:underline">
                    Voir tous les mouvements
                  </Link>
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted">
              {p.connected
                ? "Aucune transaction lue (droit « Transactions » manquant sur la clé Pennylane ?)."
                : "Connectez Pennylane pour lire les transactions."}
            </p>
          )}
        </Card>

        {manage && (
          <Card className="min-w-0">
            <h2 className="mb-1 text-lead font-semibold text-fg">Réglages</h2>
            <p className="mb-3 text-xs text-muted">
              Seule information à donner une fois : le régime de TVA et son jour d&apos;échéance dépendent de votre
              dossier, ALTAIR ne les devine pas. Demandez-les à votre expert-comptable.
            </p>
            <ActionForm
              action={cashSettingsAction}
              hidden={{
                establishmentId: est.id,
                [CHAMPS_LUS]: champsLus({
                  vatRegime: p.settings.vatRegime,
                  vatDueDay: String(p.settings.vatDueDay ?? ""),
                  alertThreshold: p.settings.alertThreshold ? Money.of(p.settings.alertThreshold).toFixed() : "",
                }),
              }}
              submit="Enregistrer"
            >
              <div>
                <Label
                  htmlFor="c-reg"
                  aide="Tous les mois ou tous les trois mois : votre comptable vous le dira. Une fois par an : laissez « Non renseignée »."
                >
                  Déclaration de TVA
                </Label>
                <KeptSelect id="c-reg" name="vatRegime" defaultValue={p.settings.vatRegime ?? ""} className={sel}>
                  <option value="">Non renseignée</option>
                  {VAT_REGIMES.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </KeptSelect>
              </div>
              <div>
                <Label htmlFor="c-day">Jour de paiement de la TVA (mois suivant la période)</Label>
                <Input
                  id="c-day"
                  name="vatDueDay"
                  inputMode="numeric"
                  defaultValue={p.settings.vatDueDay ?? ""}
                  placeholder="ex. 19"
                />
              </div>
              <div>
                <Label htmlFor="c-thr">Seuil d&apos;alerte du solde (€)</Label>
                <Input
                  id="c-thr"
                  name="alertThreshold"
                  inputMode="decimal"
                  defaultValue={p.settings.alertThreshold ? Money.of(p.settings.alertThreshold).toFixed() : ""}
                  placeholder="ex. 5000"
                />
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
