import { Fragment } from "react";
import Link from "next/link";
import { PhoneFold } from "@/components/ui/phone-fold";
import { PhoneTable } from "@/components/ui/phone-table";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { Money, amountChange, formatDeducted, formatEUR } from "@/lib/finance";
import { taxBelowLines } from "@/lib/finance/profit";
import type { PreBilan } from "@/lib/services/finance/pre-bilan";

const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const amount = (v: string | null, opts: { minus?: boolean } = {}) => {
  if (v === null) return <span className="text-xs text-muted">Donnée manquante</span>;
  const m = Money.of(v);
  return (
    <span className={m.isNegative() && !opts.minus ? "text-danger" : ""}>
      {opts.minus ? formatDeducted(m) : formatEUR(m)}
    </span>
  );
};
const variation = (cur: string | null, prev: string | null) => {
  if (cur === null || prev === null) return "—";
  return amountChange(cur, prev) ?? "—";
};
const CLOSING = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const CHARGE_KEYS = new Set(["cogs", "external", "taxes", "payroll", "tax"]);
const TOTAL_KEYS = new Set(["operating", "net"]);

/** Compte de résultat estimé, à côté de l'exercice précédent. */
export function ResultTable({ data, year }: { data: PreBilan; year: number }) {
  return (
    <Card className="mt-6" data-section="prebilan-result">
      <CardTitle
        hint={`${
          data.fiscalEnd.mixed
            ? "Vos sociétés n'ont pas le même mois de clôture : année civile affichée, choisissez un établissement pour voir son exercice."
            : data.fiscalEnd.known
              ? `Exercice clos fin ${CLOSING[data.fiscalEnd.month - 1]} ${year}.`
              : "Exercice supposé civil (1er janvier – 31 décembre) : réglez le mois de clôture dans Réglages › Mes restaurants."
        } ${data.finished ? "Année complète." : `À date : du ${frDate(data.period.from)} au ${frDate(data.period.to)}, comparé à la même période de ${year - 1}.`}`}
      >
        Compte de résultat estimé {year}
      </CardTitle>
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Rubrique</th>
              <th>Comptes</th>
              <th className="text-right">{year}</th>
              <th className="text-right">{year - 1}</th>
              <th className="text-right">Variation</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((l) => (
              <Fragment key={l.key}>
                <tr data-line={l.key} className={TOTAL_KEYS.has(l.key) ? "font-semibold" : ""}>
                  <td>{l.label}</td>
                  <td className="text-xs text-muted">{l.accounts}</td>
                  <td className="num text-right">{amount(l.current, { minus: CHARGE_KEYS.has(l.key) })}</td>
                  <td className="num text-right text-muted">{amount(l.previous, { minus: CHARGE_KEYS.has(l.key) })}</td>
                  <td className="num text-right text-muted">{variation(l.current, l.previous)}</td>
                </tr>
                {l.detail?.map((d) => (
                  <tr key={`${l.key}-${d.label}`} className="text-xs text-muted">
                    <td className="pl-6">{d.label}</td>
                    <td />
                    <td className="num text-right">{amount(d.current, { minus: true })}</td>
                    <td className="num text-right">{amount(d.previous, { minus: true })}</td>
                    <td className="num text-right">{variation(d.current, d.previous)}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}

/** Le même résultat, mois par mois. */
export function MonthsTable({ data, year, selection }: { data: PreBilan; year: number; selection: string }) {
  const taxNote = taxBelowLines(data.months.rows, data.months.total.line, "month");
  return (
    <Card className="mt-6" data-section="prebilan-months">
      <CardTitle>Mois par mois</CardTitle>
      <PhoneFold label="Voir les mois">
        <div className="overflow-x-auto">
          <PhoneTable className={tableClass}>
            <thead>
              <tr>
                <th>Mois</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Résultat avant impôt</th>
                <th className="text-right">Impôt estimé</th>
                <th className="text-right">Résultat après impôt</th>
                <th className="text-right">Après impôt {year - 1}</th>
              </tr>
            </thead>
            <tbody>
              {data.months.rows.map((r) => (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="num text-right">{amount(r.line.revenueHt.value)}</td>
                  <td className="num text-right">{amount(r.line.profitBeforeTax.value)}</td>
                  <td className="num text-right text-muted">{amount(r.line.tax.value, { minus: true })}</td>
                  <td className="num text-right font-medium">{amount(r.line.profitAfterTax.value)}</td>
                  <td className="num text-right text-muted">{amount(r.compare?.line.profitAfterTax.value ?? null)}</td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
        </div>
      </PhoneFold>
      {taxNote && <p className="mt-3 text-xs text-muted">{taxNote}</p>}
      <p className="mt-2 text-xs">
        <Link
          className="text-accent hover:underline"
          href={`/finance/benefice?${new URLSearchParams({ e: selection, from: data.period.from, to: data.period.to, maille: "month", cmp: "same_date" })}`}
        >
          Détail par jour, semaine et plat dans Bénéfice
        </Link>
      </p>
    </Card>
  );
}
