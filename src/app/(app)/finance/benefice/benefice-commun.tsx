import { pourquoiManque } from "@/lib/help/manques";
import { evolutionText } from "@/lib/finance/compare";
import { Money, formatDeducted, formatEUR, profitDelta, type Figure, type ProfitLine } from "@/lib/finance";

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const eur = (f: Figure) =>
  f.value === null ? (
    <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
      Donnée manquante
    </span>
  ) : (
    formatEUR(Money.of(f.value))
  );
const signed = (f: Figure) => {
  if (f.value === null)
    return (
      <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
        Donnée manquante
      </span>
    );
  const m = Money.of(f.value);
  return <span className={m.isNegative() ? "text-danger" : ""}>{formatEUR(m)}</span>;
};
/** Montant retranché : « −x » ; un montant négatif (avoir, impôt en moins sur une perte) s'affiche « +x ». */
const charge = (f: Figure) => {
  if (f.value === null)
    return (
      <span data-manque={pourquoiManque(f)} className="text-xs text-muted">
        Donnée manquante
      </span>
    );
  return formatDeducted(Money.of(f.value));
};

function Delta({ cur, prev, incomplete }: { cur: Figure; prev: Figure | undefined; incomplete?: boolean }) {
  if (!prev) return null;
  const d = profitDelta(cur, prev);
  if (!d) return <span className="text-xs text-muted">—</span>;
  const m = Money.of(d.amount);
  const tone = m.isZero() ? "text-muted" : m.isNegative() ? "text-danger" : incomplete ? "text-muted" : "text-success";
  return (
    <span className={`text-xs ${tone}`}>
      {m.isNegative() ? "" : "+"}
      {formatEUR(m)}
      {/* C-06 (audit 21/12) : même écriture que Mon argent (« × 4,1 » au-delà de +200 %), rien sur une base en perte. */}
      {d.pct !== null &&
        prev.value !== null &&
        !Money.of(prev.value).isNegative() &&
        !Money.of(prev.value).isZero() && <> ({evolutionText(d.pct)})</>}
    </span>
  );
}

/** Appelée comme une fonction (pas un composant) : PhoneTable lit ainsi les cellules et leur met le titre de colonne. */
export function lineCells({ line, prev, incomplete }: { line: ProfitLine; prev?: ProfitLine; incomplete?: boolean }) {
  return (
    <>
      <td className="num text-right">
        {eur(line.revenueHt)}
        {prev && (
          <span className="block">
            <Delta cur={line.revenueHt} prev={prev.revenueHt} />
          </span>
        )}
      </td>
      <td className="num text-right text-muted">{charge(line.costOfGoods)}</td>
      <td className="num text-right text-muted">{charge(line.payroll)}</td>
      <td className="num text-right text-muted">{charge(line.otherCharges)}</td>
      <td className="num text-right">{signed(line.profitBeforeTax)}</td>
      <td className="num text-right text-muted">{charge(line.tax)}</td>
      <td className="num text-right font-semibold">
        {signed(line.profitAfterTax)}
        {prev && (
          <span className="block font-normal">
            <Delta cur={line.profitAfterTax} prev={prev.profitAfterTax} incomplete={incomplete} />
          </span>
        )}
      </td>
      <td className="num text-right text-muted">
        {line.netMargin.value === null ? "—" : `${line.netMargin.value.replace(".", ",").replace(/^-/, "−")} %`}
      </td>
    </>
  );
}

export const money = (v: string | null) =>
  v === null ? <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span> : formatEUR(Money.of(v));
export const moneySigned = (v: string | null) =>
  v === null ? (
    <span className="whitespace-nowrap text-xs text-muted">Donnée manquante</span>
  ) : (
    <span className={Money.of(v).isNegative() ? "text-danger" : ""}>{formatEUR(Money.of(v))}</span>
  );
export const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** Tablette en portrait : colonnes resserrées, la dernière (marge nette, avoirs en attente) sortait de l'écran (audit 23/12). */
export const TABLET_TIGHT = "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5";

export const HEAD = (first: string, compare: boolean) => (
  <thead>
    <tr>
      <th>{first}</th>
      <th className="text-right">CA HT</th>
      <th className="text-right">Marchandises</th>
      <th className="text-right">Masse salariale</th>
      <th className="text-right">Autres charges</th>
      <th className="text-right">Avant impôt</th>
      <th className="text-right">Impôt estimé</th>
      <th className="text-right">
        Après impôt{compare && <span className="block normal-case tracking-normal">(écart vs comparaison)</span>}
      </th>
      <th className="text-right">Marge nette</th>
    </tr>
  </thead>
);
