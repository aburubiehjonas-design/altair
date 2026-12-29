import { restaurantDuStock } from "../commun";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { valuationLabel } from "@/lib/finance";
import { foodCostReport } from "@/lib/services/purchasing/food-cost";
import { validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { Alert, Card, EmptyState, buttonClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ModuleHeader } from "@/components/purchasing/module-header";
import { loadScope } from "../../scope-data";
import { ChoixPeriode, ConsommationParGroupe, PrincipauxEcarts, StocksParZone, day } from "./parties";

export const metadata: Metadata = { title: "Ratio matière" };
/**
 * Ratio matière (v0.393, lot 4 Achats) : pour le patron, le directeur d'exploitation et le contrôleur de gestion.
 * Entre deux inventaires validés : valeur du stock (par zone), consommation réelle, théorique, écart, ratio sur le CA HT.
 */
export default async function FoodCostPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = await restaurantDuStock(s.ctx, scope);
  const header = <ModuleHeader title="Ratio matière" back="/stocks/inventaires" />;
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const invs = await validatedInventories(s.ctx, est);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const closing = invs.find((i) => i.id === one("fin")) ?? invs[0];
  const openingCandidates = invs.filter((i) => closing && i.countDate < closing.countDate);
  const opening = openingCandidates.find((i) => i.id === one("debut")) ?? openingCandidates[0];
  const form = <ChoixPeriode scope={scope} est={est} invs={invs} opening={opening} closing={closing} />;
  if (invs.length >= 2 && closing && !opening)
    return (
      <>
        {header}
        {form}
        <Alert tone="warning" title={`Aucun inventaire validé avant le ${day(closing.countDate)}`}>
          Choisissez un inventaire de fin plus récent.
        </Alert>
      </>
    );
  // Un inventaire de début qui ne précède pas la fin est remplacé : la page le dit (C12-234, comme Théorique / réel).
  const demande = invs.find((i) => i.id === one("debut"));
  if (!closing || !opening) {
    return (
      <>
        {header}
        <div className="mb-4 flex">
          <EstablishmentPicker action="/stocks/ratio-matiere" establishments={scope.establishments} selected={est} />
        </div>
        <Card>
          <EmptyState
            title="Il faut deux inventaires validés"
            action={
              <LienIci href="/stocks/inventaires" className={buttonClass("primary", "sm")}>
                Faire un inventaire
              </LienIci>
            }
          >
            Un en fin de mois, un le mois suivant.
          </EmptyState>
        </Card>
      </>
    );
  }
  let r: Awaited<ReturnType<typeof foodCostReport>>;
  try {
    r = await foodCostReport(s.ctx, opening.id, closing.id);
  } catch (e) {
    if (e instanceof StockError)
      return (
        <>
          {header}
          {form}
          <Alert tone="warning" title={e.message} />
        </>
      );
    throw e;
  }
  const f = r.figures;
  const gapHref = `/stocks/ecarts?e=${est}&debut=${opening.id}&fin=${closing.id}`;
  return (
    <>
      {header}
      {form}
      <p className="mb-4 text-sm text-muted" data-foodcost-period>
        Du {day(r.gap.opening.countDate)} au {day(r.gap.closing.countDate)} · {pluriel(r.gap.periodDays, "jour")} ·
        valorisation : {valuationLabel(r.gap.method)}
      </p>
      {demande && demande.id !== opening.id && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={`L'inventaire du ${day(demande.countDate)} n'est pas avant celui du ${day(closing.countDate)} : calcul depuis le ${day(opening.countDate)}.`}
          />
        </div>
      )}
      {!r.canSeeSales && (
        <div className="mb-4">
          <Alert tone="info" title="Ratio visible par la direction (chiffre d'affaires)." />
        </div>
      )}
      {r.sales && r.sales.amountHt === null && (
        <div className="mb-4">
          <Alert tone="warning" title="Chiffre d'affaires : Donnée manquante">
            Aucune vente reçue sur cette période : ni de la caisse, ni d&apos;un fichier importé.
          </Alert>
        </div>
      )}
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3" data-foodcost-figures>
        <FigureCard compact figure={f.actualRatio} emphasis lowerIsBetter />
        <FigureCard compact figure={f.theoreticalRatio} lowerIsBetter />
        <FigureCard compact figure={f.gapPts} lowerIsBetter />
        {f.revenue && <FigureCard compact figure={f.revenue} />}
        <FigureCard compact figure={f.actual} lowerIsBetter />
        <FigureCard compact figure={f.lost} lowerIsBetter />
      </div>

      <ConsommationParGroupe r={r} />
      <StocksParZone r={r} />
      <PrincipauxEcarts r={r} href={gapHref} />
    </>
  );
}
