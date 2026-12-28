import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { subscriptionsOverview } from "@/lib/services/finance/subscriptions";
import { SUBSCRIPTION_FREQUENCIES, subscriptionDueSoon } from "@/lib/finance/subscriptions";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";
import { Money, formatEUR } from "@/lib/finance/money";
import { Alert, Badge, Card, EmptyState, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Abonnements" };
const eur = (v: string) => formatEUR(Money.of(v));
const fr = (d: string) => d.split("-").reverse().join("/");
const ORIGIN = { facture: "Factures fournisseur", charge: "Charges", declare: "Charge récurrente saisie" } as const;

/** FIN-SUBS-001 à 003 : abonnements payés, détectés automatiquement dans les factures et les charges. */
export default async function SubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const { list, totals, fixed, fixedTotals, sources } = await subscriptionsOverview(
    s.ctx,
    scope.establishmentIds,
    today,
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Abonnements"
        description="Ce que vous payez régulièrement : logiciels, téléphone, location de matériel. ALTAIR le trouve seul dans vos factures et vos charges des 26 derniers mois. Loyer, assurances, salaires et impôts sont listés à part, hors du total. Ces coûts sont estimés : la comptabilité officielle reste Pennylane."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" action="/finance/abonnements" className="flex items-end gap-2">
              <Select
                name="e"
                defaultValue={scope.selection}
                aria-label="Établissement"
                className="h-9 min-w-48 text-meta"
              >
                <option value="all">Tous les établissements</option>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
              <SubmitOnChange />
              <button
                data-soc-fallback
                type="submit"
                className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
              >
                Afficher
              </button>
            </form>
          ) : undefined
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {!sources.invoices && (
        <div className="mb-4">
          <Alert
            tone="info"
            title="Votre rôle ne donne pas accès aux factures d'achat : seuls les abonnements repérés dans les charges apparaissent."
          />
        </div>
      )}
      {list.length > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3" data-subscription-totals>
          <Card>
            <p className="text-xs text-muted">Coût mensuel estimé (HT)</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
              {totals.count ? eur(totals.monthlyHt) : "Donnée manquante"}
            </p>
            <p className="text-xs text-muted">{pluriel(totals.count, "abonnement actif")}</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">Coût annuel estimé (HT)</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
              {totals.count ? eur(totals.yearlyHt) : "Donnée manquante"}
            </p>
            <p className="text-xs text-muted">Dernier montant × échéances par an</p>
          </Card>
          <Card>
            <p className="text-xs text-muted">À regarder</p>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
              {totals.toCheck + totals.increases}
            </p>
            <p className="text-xs text-muted">
              {totals.toCheck} sans paiement récent · {pluriel(totals.increases, "hausse")} de prix
            </p>
          </Card>
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState title="Aucun abonnement repéré">
          Il faut au moins 3 paiements réguliers d&apos;un même fournisseur (2 pour un abonnement annuel), d&apos;un
          montant stable. Reliez Pennylane dans{" "}
          <LienIci href="/administration/connexions" className="text-accent underline underline-offset-2">
            Connexions
          </LienIci>{" "}
          pour que les factures arrivent seules.
        </EmptyState>
      ) : (
        <SubscriptionTable list={list} today={today} />
      )}
      {fixed.length > 0 && (
        <section className="mt-8" data-fixed-charges aria-labelledby="ab-fixes">
          <h2 id="ab-fixes" className="text-h3 font-semibold">
            Loyer, assurances et autres charges fixes
          </h2>
          <p className="mb-3 text-sm text-muted">
            Payés eux aussi chaque mois ou chaque année, mais ce ne sont pas des abonnements
            {list.length ? " : ils ne sont pas dans le total du haut." : "."}{" "}
            {fixedTotals.count ? `Ensemble : ${eur(fixedTotals.monthlyHt)} HT par mois.` : ""} Leur détail est dans{" "}
            <LienIci href="/finance/charges-fixes" className="text-accent hover:underline">
              Charges fixes
            </LienIci>
            .
          </p>
          <SubscriptionTable list={fixed} today={today} first="Charge" />
        </section>
      )}
      <p className="mt-4 text-xs text-muted">
        Règle de repérage : paiements espacés d&apos;environ un mois (26 à 35 jours), un trimestre ou un an, montant HT
        stable à ±20 %. « À vérifier » : rien n&apos;a été payé 15 jours après l&apos;échéance attendue (abonnement
        arrêté, oublié ou facture manquante).
      </p>
    </>
  );
}

type Row = Awaited<ReturnType<typeof subscriptionsOverview>>["list"][number];

function SubscriptionTable({ list, today, first = "Abonnement" }: { list: Row[]; today: string; first?: string }) {
  return (
    <Card className="min-w-0 overflow-x-auto">
      <PhoneTable className={tableClass}>
        <thead>
          <tr>
            <th>{first}</th>
            <th>Fréquence</th>
            <th className="text-right">Dernier paiement HT</th>
            <th className="text-right">Par mois HT</th>
            <th className="text-right">Par an HT</th>
            <th>Prochaine échéance</th>
            <th>Statut</th>
          </tr>
        </thead>
        <tbody>
          {list.map((x) => (
            <tr key={x.key} data-subscription={x.label}>
              <td>
                <span className="font-medium">{x.label}</span>
                <span className="block text-xs text-muted">
                  {ORIGIN[x.origin]}
                  {x.category ? ` · ${EXPENSE_CATEGORIES.find((c) => c.code === x.category)?.label ?? x.category}` : ""}
                  {x.origin !== "declare" ? ` · ${pluriel(x.occurrences, "paiement")}` : ""}
                </span>
              </td>
              <td>{SUBSCRIPTION_FREQUENCIES.find((f) => f.code === x.frequency)?.label}</td>
              <td className="num text-right">
                {eur(x.lastHt)}
                <span className="block text-xs text-muted">le {fr(x.lastDate)}</span>
              </td>
              <td className="num text-right font-medium">{eur(x.monthlyHt)}</td>
              <td className="num text-right">{eur(x.yearlyHt)}</td>
              <td>
                {x.nextDate ? fr(x.nextDate) : "Aucune"}
                {x.endsOn && <span className="block text-xs text-muted">se termine le {fr(x.endsOn)}</span>}
                {subscriptionDueSoon(x, today) && (
                  <span className="block text-xs text-accent">
                    {x.nextDate === today ? "aujourd'hui" : "dans moins de 7 jours"}
                  </span>
                )}
              </td>
              <td className="space-y-1">
                {x.status === "a_verifier" ? (
                  <>
                    <Badge tone="warning">À vérifier</Badge>
                    <span className="block text-xs text-muted">aucun paiement depuis le {fr(x.lastDate)}</span>
                  </>
                ) : (
                  <Badge tone="success">Actif</Badge>
                )}
                {x.increasePct && (
                  <span className="block text-xs text-danger" data-increase>
                    Hausse de {x.increasePct.replace(".", ",")} % (avant : {eur(x.previousHt!)})
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </PhoneTable>
    </Card>
  );
}
