import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { PROFIT_GRANULARITIES } from "@/lib/finance";
import { weatherLabel } from "@/lib/context/parsers";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { frDate, lineCells, TABLET_TIGHT, HEAD } from "./benefice-commun";
import type { ProfitPageData } from "./benefice-donnees";

/** Bénéfice période par période. */
export function ProfitTableCard({
  cmpLabel,
  context,
  data,
  granularity,
  idle,
  incomplete,
  q,
  t,
}: {
  cmpLabel: ProfitPageData["cmpLabel"];
  context: ProfitPageData["context"];
  data: NonNullable<ProfitPageData["data"]>;
  granularity: ProfitPageData["granularity"];
  idle: ProfitPageData["idle"];
  incomplete: ProfitPageData["incomplete"];
  q: ProfitPageData["q"];
  t: NonNullable<ProfitPageData["t"]>;
}) {
  return (
    <Card className="mt-6" data-section="profit-table">
      <CardTitle hint={cmpLabel.hint || undefined}>
        {PROFIT_GRANULARITIES.find((g) => g.code === granularity)!.label} par{" "}
        {granularity === "day" ? "jour" : granularity === "week" ? "semaine" : "mois"}
        {data.comparePeriod && (
          <span className="font-normal text-muted"> · comparé&nbsp;: {cmpLabel.label.toLowerCase()}</span>
        )}
      </CardTitle>
      <PhoneFold label="Voir le tableau détaillé">
        <div className="overflow-x-auto">
          <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
            {HEAD(granularity === "day" ? "Jour" : granularity === "week" ? "Semaine" : "Mois", !!data.comparePeriod)}
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.key} data-bucket={r.key}>
                  <td className="whitespace-nowrap">
                    {granularity === "day" ? (
                      <Link
                        className="hover:text-accent hover:underline"
                        href={q({ maille: "hour", jour: r.key })}
                        title="Voir heure par heure"
                      >
                        {r.label}
                      </Link>
                    ) : (
                      r.label
                    )}
                    {granularity === "day" && weatherLabel(context?.weather.get(r.key)) && (
                      <span className="block text-xs text-muted" data-weather>
                        {weatherLabel(context?.weather.get(r.key))}
                      </span>
                    )}
                    {r.compare && (
                      <span className="block text-xs text-muted">
                        vs {frDate(r.compare.period.from)}
                        {r.compare.period.to !== r.compare.period.from ? ` → ${frDate(r.compare.period.to)}` : ""}
                        {granularity === "day" && weatherLabel(context?.weather.get(r.compare.period.from))
                          ? ` (${weatherLabel(context?.weather.get(r.compare.period.from))})`
                          : ""}
                      </span>
                    )}
                  </td>
                  {lineCells({ incomplete, line: r.line, prev: r.compare?.line })}
                </tr>
              ))}
              <tr className="font-semibold">
                <td>{t.label}</td>
                {lineCells({ incomplete, line: t.line, prev: t.compare?.line })}
              </tr>
            </tbody>
          </PhoneTable>
        </div>
        <MotsDuTableau
          mots={{
            Marchandises: "Ce que coûtent les produits consommés ou achetés sur la période.",
            "Masse salariale": "Ce que coûte votre équipe, avec les cotisations payées par l'entreprise.",
            "Autres charges": "Le loyer, l'énergie, les assurances et les autres frais, comptés jour par jour.",
            "Avant impôt": "Ce qu'il reste des ventes une fois tous ces coûts retirés.",
            "Impôt estimé":
              "L'impôt sur les bénéfices, calculé avec votre taux. Aucun impôt quand il n'y a pas de bénéfice.",
            "Marge nette": "Sur 100 € vendus hors taxes, ce qu'il vous reste après impôt.",
          }}
        />
      </PhoneFold>
      {idle && (
        <p className="mt-3 text-xs text-muted" data-idle-charges>
          {idle}
        </p>
      )}
    </Card>
  );
}
