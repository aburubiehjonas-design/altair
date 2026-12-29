import { restaurantDuStock } from "../commun";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { requirePage } from "@/lib/auth/session";
import { pluriel } from "@/lib/format/pluriel";
import { valuationLabel } from "@/lib/finance";
import { theoreticalGap, validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { day, type Ecarts } from "./ecarts-commun";
import { ChoixDesInventaires } from "./choix-des-inventaires";
import { TableauDesEcarts } from "./tableau-des-ecarts";

export const metadata: Metadata = { title: "Théorique / réel" };

export default async function GapPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = await restaurantDuStock(s.ctx, scope);
  const header = (
    <PageHeader
      eyebrow="ALTAIR Stocks"
      title="Théorique / réel"
      description="Entre deux inventaires, ALTAIR compare ce qui est vraiment sorti du stock avec ce que vos ventes et vos pertes expliquent. Le reste est l'écart inexpliqué, compté au prix de l'inventaire final. C'est une estimation de gestion : Pennylane reste la comptabilité officielle."
    />
  );
  if (!est)
    return (
      <>
        {header}
        <EmptyState title="Aucun établissement accessible" />
      </>
    );
  const invs = await validatedInventories(s.ctx, est);
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const closingId = invs.some((i) => i.id === one("fin")) ? one("fin") : invs[0]?.id;
  const closing = invs.find((i) => i.id === closingId);
  const openingCandidates = invs.filter((i) => closing && i.countDate < closing.countDate);
  const openingId = openingCandidates.some((i) => i.id === one("debut")) ? one("debut") : openingCandidates[0]?.id;
  // Inventaire initial demandé mais non antérieur à l'inventaire final : on le signale au lieu de le remplacer en silence.
  const askedOpening = invs.find((i) => i.id === one("debut"));
  const openingReplaced = !!askedOpening && askedOpening.id !== openingId;
  const form = <ChoixDesInventaires scope={scope} est={est} invs={invs} openingId={openingId} closingId={closingId} />;
  if (invs.length >= 2 && closing && !openingCandidates.length) {
    return (
      <>
        {header}
        {form}
        <Alert tone="warning" title={`Aucun inventaire validé antérieur au ${day(closing.countDate)}`}>
          L&apos;inventaire final doit être postérieur à l&apos;inventaire initial : choisissez un inventaire final plus
          récent.
        </Alert>
      </>
    );
  }
  if (!openingId || !closingId) {
    return (
      <>
        {header}
        {form}
        <Card>
          <EmptyState
            title="Deux inventaires validés sont nécessaires"
            action={
              <LienIci href="/stocks/inventaires" className={buttonClass("secondary", "sm")}>
                Inventaires
              </LienIci>
            }
          >
            L&apos;écart se mesure entre deux comptages validés du même établissement.
          </EmptyState>
        </Card>
      </>
    );
  }
  let gap: Ecarts;
  try {
    gap = await theoreticalGap(s.ctx, openingId, closingId);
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
  const f = gap.figures;
  return (
    <>
      {header}
      {form}
      {openingReplaced && closing && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={`Inventaire initial du ${day(askedOpening!.countDate)} non antérieur à l'inventaire final du ${day(closing.countDate)} : comparaison depuis le ${day(gap.opening.countDate)}.`}
          />
        </div>
      )}
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-3">
        <FigureCard compact figure={f.actual} />
        <FigureCard compact figure={f.theoretical} />
        <FigureCard compact figure={f.lost} />
        <FigureCard compact figure={f.unexplained} emphasis />
        <FigureCard compact figure={f.coverage} />
        <FigureCard compact figure={gap.rotation.figure} />
      </div>
      <Ensuite telephone>
        <Card>
          <CardTitle
            hint={`Du ${day(gap.opening.countDate)} au ${day(gap.closing.countDate)} (${pluriel(gap.periodDays, "jour")}) · valorisation : ${valuationLabel(gap.method)} · ${gap.rows.some((r) => r.covered && !r.uncountedAtClose && r.values.unexplained) ? "les plus gros écarts" : "les plus grosses consommations"} en premier.`}
          >
            {gap.rows.length} produit{gap.rows.length > 1 ? "s" : ""}
          </CardTitle>
          {!gap.rows.length ? (
            <p className="text-sm text-muted">Aucun produit compté ni mouvement sur la période.</p>
          ) : (
            <TableauDesEcarts
              gap={gap}
              est={est}
              showAll={one("tout") === "1"}
              askedPage={Math.floor(Number(one("p")) || 1)}
            />
          )}
        </Card>
      </Ensuite>
    </>
  );
}
