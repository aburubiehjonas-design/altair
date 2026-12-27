import { PurchasesGapAlert } from "@/components/finance/purchases-gap-alert";
import { yearPurchasesGap } from "@/lib/services/finance/purchases-short";
import Link from "next/link";
import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { monthLabel, monthPeriod, parseMonth, allMissing } from "@/lib/finance";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { fixedChargesOfMonth } from "@/lib/services/finance/fixed-charges";
import { monthToYesterday, todayParis } from "@/lib/web/scope";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { loadScope } from "../../scope-data";
import { AjoutCharge } from "./ajout-charge";
import { CaDuMois } from "./ca-du-mois";
import { ChoixMois } from "./choix-mois";
import { PostesDuMois } from "./postes-du-mois";
import { Saisies } from "./saisies";

export const metadata: Metadata = { title: "Charges fixes" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Charges fixes (v0.568, demande du porteur 18/12) : le mois en trois chiffres (CA de caisse, charges, résultat estimé), le
 * CA jour par jour, puis les charges fixes poste par poste. Pennylane d'abord (bail, énergie, eau lus et rangés tout seuls) ;
 * la saisie en quatre champs ne sert qu'en secours.
 */
export default async function FixedChargesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const month = parseMonth(one(sp.mois)) ?? todayParis().slice(0, 7);
  const fullMonth = monthPeriod(month);
  const today = todayParis();
  // Audit v0.700 AX-01 (v0.701) : charges du mois en cours proratisées au jour, comme sur Résultat et Bénéfice, et
  // arrêtées à hier comme eux (C19-319).
  const toDate = monthToYesterday(fullMonth, today);
  const period = toDate ?? fullMonth;
  const [data, arrivals] = await Promise.all([
    fixedChargesOfMonth(s.ctx, scope.establishmentIds, period, { listTo: toDate ? today : period.to }),
    salesArrivals(s.ctx, scope.establishmentIds, period, today),
  ]);
  const r = data.result;
  const purchasesGap = await yearPurchasesGap(s.ctx, scope.establishmentIds, period, r);
  const canCreate = hasPermission(s.ctx, "expenses.create");
  const canDelete = hasPermission(s.ctx, "expenses.delete");
  const e = scope.selection;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Charges fixes"
        description="Bail, électricité, gaz, eau, assurance… Lus tout seuls dans Pennylane ; ajoutez ici seulement ce qui manque. Avec le chiffre d'affaires, vous avez le résultat de chaque mois."
      />

      <ChoixMois month={month} e={e} establishments={scope.establishments} />

      {data.pennylaneConnected === false && (
        <div className="mb-4">
          <Alert tone="info" title="Reliez Pennylane : le bail et les factures d'énergie arriveront tout seuls">
            <LienIci href="/banque/pennylane" className="underline">
              Relier Pennylane
            </LienIci>{" "}
            ou ajoutez vos charges fixes ci-dessous en attendant.
          </Alert>
        </div>
      )}

      <LateSalesAlert
        {...arrivals}
        fromBooks={r.revenueFromBooks === "all"}
        names={
          new Map(scope.establishments.filter((x) => scope.establishmentIds.includes(x.id)).map((x) => [x.id, x.name]))
        }
      />
      <PurchasesGapAlert gap={purchasesGap} />
      {!allMissing([r.revenueHt, r.chargesHt, r.operatingResult]) && (
        <section aria-label="Résultat du mois" className="grid gap-4 sm:grid-cols-3">
          <h2 className="sr-only">Chiffres clés</h2>

          <FigureCard figure={r.revenueHt} compact />
          <FigureCard figure={r.chargesHt} compact lowerIsBetter />
          <FigureCard figure={r.operatingResult} emphasis compact />
        </section>
      )}
      <p className="mt-2 text-xs text-muted">
        {toDate && (
          <span className="block font-medium" data-month-to-date>
            Mois en cours : {toDate.to.endsWith("-01") ? "le 1er" : `du 1er au ${Number(toDate.to.slice(8, 10))}`}{" "}
            {monthLabel(month).split(" ")[0]?.toLowerCase()}, charges comptées au jour près (mêmes chiffres que Résultat
            et Bénéfice).
          </span>
        )}
        Estimation de gestion (chiffre d&apos;affaires − achats, salaires et charges du mois), jamais un résultat
        comptable : Pennylane et l&apos;expert-comptable font foi.{" "}
        <Link href={`/finance/mon-argent?maille=day${e !== "all" ? `&e=${e}` : ""}`} className="underline">
          Bénéfice jour par jour
        </Link>
      </p>

      <CaDuMois r={r} fullMonth={fullMonth} today={today} />

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <PostesDuMois data={data} />
        <AjoutCharge canCreate={canCreate} establishments={scope.establishments} e={e} from={period.from} />
      </div>

      <Saisies data={data} canDelete={canDelete} />
    </>
  );
}
