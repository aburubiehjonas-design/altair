import { pourquoiManque } from "@/lib/help/manques";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import type { Figure } from "@/lib/finance";
import { monthDetail, monthSummaries, type DetailLine } from "@/lib/finance/sales-history";
import { getSalesHistory } from "@/lib/services/finance/sales-history";
import {
  Alert,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { formatFigure } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Historique mensuel" };
export const dynamic = "force-dynamic";

function V({ f }: { f: Figure }) {
  const title = [f.formula, ...f.sources, ...f.warnings].join(" · ");
  if (f.value === null)
    return (
      <span data-manque={pourquoiManque(f)} className="text-xs text-muted" title={title} data-figure={f.key}>
        Donnée manquante
      </span>
    );
  return (
    <span className="num" title={title} data-figure={f.key}>
      {formatFigure(f)}
    </span>
  );
}

const monthLabel = (m: string) =>
  new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${m}T00:00:00Z`),
  );

function DetailTable({
  title,
  lines,
  qty = true,
  testid,
}: {
  title: string;
  lines: DetailLine[];
  qty?: boolean;
  testid: string;
}) {
  if (!lines.length) return null;
  const vat = lines.some((l) => l.vat);
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <div className="mt-3 max-h-112 overflow-auto">
        <PhoneTable className={tableClass} data-history-detail={testid}>
          <thead>
            <tr>
              <th>{vat ? "Taux" : "Libellé"}</th>
              {qty && !vat && <th className="text-right">Quantité</th>}
              <th className="text-right">{vat ? "HT" : lines[0]!.amount.label}</th>
              {vat && <th className="text-right">TVA</th>}
              {vat && <th className="text-right">TTC</th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.category}|${l.label}|${i}`}>
                <td>
                  {l.label}
                  {l.category && l.category !== l.label && (
                    <span className="block text-xs text-muted">{l.category}</span>
                  )}
                </td>
                {qty && !vat && (
                  <td className="text-right">
                    <V f={l.quantity} />
                  </td>
                )}
                <td className="text-right">
                  <V f={l.amount} />
                </td>
                {vat && l.vat && (
                  <td className="text-right">
                    <V f={l.vat} />
                  </td>
                )}
                {vat && l.ttc && (
                  <td className="text-right">
                    <V f={l.ttc} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}

/**
 * Ventes › Historique mensuel (v0.657.0) : totaux du mois importés depuis les exports Excel « Synthèse » de Cashpad,
 * en attendant l'API. Comparaison au même mois de l'année précédente ; détail du mois choisi (produits, catégories,
 * TVA, règlements). Ces chiffres ne sont jamais ajoutés aux ventes (tickets) d'ALTAIR.
 */
export default async function SalesHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => scope.establishmentIds.includes(e.id)) ?? scope.establishments[0];
  const header = (
    <PageHeader
      eyebrow="ALTAIR Ventes"
      title="Historique mensuel"
      description="Les totaux de chaque mois tirés de vos exports Excel Cashpad (chiffre d'affaires, produits, TVA, règlements). Ils servent aux comparaisons et ne sont jamais ajoutés à vos ventes."
    />
  );
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement">Créez d'abord un établissement.</EmptyState>
      </>
    );
  const rows = await getSalesHistory(s.ctx, est.id);
  const months = monthSummaries(rows);
  const wanted = typeof sp.mois === "string" && /^\d{4}-\d{2}$/.test(sp.mois) ? `${sp.mois}-01` : null;
  const current = months.find((m) => m.month === wanted) ?? months[0];
  const detail = current ? monthDetail(rows, current.month) : null;
  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {scope.establishments.length > 1 && (
          <form className="flex items-end gap-2">
            <label className="text-sm">
              <span className="mb-1 block text-xs text-muted">Établissement</span>
              <Select name="e" defaultValue={est.id}>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </label>
            <button className={buttonClass("secondary")}>Afficher</button>
          </form>
        )}
        <LienIci href="/ventes" className={buttonClass("secondary")}>
          Importer un export Cashpad
        </LienIci>
      </div>
      {!months.length ? (
        <div data-history-empty>
          <EmptyState title="Aucun export importé pour cet établissement">
            Dans le back-office Cashpad, exportez en Excel «&nbsp;Chiffre d'affaire - Synthèse&nbsp;», «&nbsp;Ventes
            produits - Synthèse&nbsp;», «&nbsp;TVA&nbsp;» ou «&nbsp;Règlements - Synthèse&nbsp;» avec
            «&nbsp;Regroupement : Par mois&nbsp;», puis déposez le fichier dans la page «&nbsp;Import des ventes&nbsp;».
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-4">
          <Alert tone="info" title="Totaux mensuels importés, pas des tickets">
            Ces chiffres viennent des exports Cashpad déposés par l'établissement. Ils ne remplacent ni les ventes lues
            par l'API Cashpad ni la comptabilité Pennylane.
          </Alert>
          <Card>
            <CardTitle>Mois par mois</CardTitle>
            <div className="mt-3 overflow-auto">
              <PhoneTable className={tableClass} data-history-months>
                <thead>
                  <tr>
                    <th>Mois</th>
                    <th className="text-right">CA</th>
                    <th className="text-right">N−1</th>
                    <th className="text-right">Évolution</th>
                    <th className="text-right">Tickets</th>
                    <th className="text-right">Couverts</th>
                    <th className="text-right">Ticket moyen</th>
                    <th className="text-right">Couvert moyen</th>
                    <th className="text-right">TVA</th>
                    <th className="text-right">Encaissé</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr
                      key={m.month}
                      data-history-month={m.month}
                      className={m.month === current?.month ? "bg-surface-2" : undefined}
                    >
                      <td>
                        <Link
                          href={`/ventes/historique?e=${est.id}&mois=${m.month.slice(0, 7)}`}
                          className="capitalize"
                        >
                          {monthLabel(m.month)}
                        </Link>
                        <span className="block text-xs text-muted">
                          {m.basis}
                          {m.inProgress && " · mois incomplet"}
                        </span>
                      </td>
                      {[
                        m.revenue,
                        m.revenuePrev,
                        m.growth,
                        m.tickets,
                        m.covers,
                        m.avgTicket,
                        m.avgCover,
                        m.vat,
                        m.collected,
                      ].map((f) => (
                        <td key={f.key} className="text-right">
                          <V f={f} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </Card>
          {current && detail && (
            <>
              <h2 className="text-lg font-semibold capitalize">{monthLabel(current.month)}</h2>
              <div className="grid gap-4 lg:grid-cols-2">
                <DetailTable title="Catégories" lines={detail.categories} testid="categories" />
                <DetailTable title="Taux de TVA" lines={detail.vat} testid="vat" />
                <DetailTable title="Règlements" lines={detail.payments} testid="payments" />
                <DetailTable title="Produits" lines={detail.products} testid="products" />
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
