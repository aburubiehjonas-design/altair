/**
 * ALTAÏR PDF : vérification d'une facture électronique (Factur-X ou ZUGFeRD 2), d'après les données jointes au PDF.
 * Règle pure, sans base ni moteur : les montants y sont écrits tels quels, sans rien deviner de la mise en page.
 *
 * Contrôles : quantité × prix net (remises et frais de la ligne compris) = montant de la ligne, lignes − remises + frais = HT,
 * base × taux = TVA pour chaque taux, HT + TVA = TTC, reste à payer, puis les totaux sont cherchés sur la page : la version
 * lue par l'ordinateur et la version lue par l'œil doivent dire la même chose. Rien n'est jamais corrigé.
 */
import { balises, contenuDe } from "@/lib/files/balises";
import { compteur, type Morceaux } from "@/lib/files/par-morceaux";
import { D, toDecimal } from "@/lib/finance/decimal";
import {
  close,
  type FinanceFinding,
  type FinanceReport,
  type FinanceStatus,
  fr,
  numbersOf,
} from "./finance-check-commun";

/** Données jointes lues au plus : une facture de mille lignes pèse environ 2 Mo. */
export const EINVOICE_MAX_BYTES = 4 * 1024 * 1024;
const MOST_LINES = 5000;
/** Écarts écrits au plus ; les suivants sont comptés. */
const MOST_FINDINGS = 50;

const words = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const inside = (xml: string, name: string) => contenuDe(xml, name, true) ?? "";
const text = (xml: string, name: string) => words(inside(xml, name).slice(0, 300));

function amount(raw: string): D | null {
  const s = raw.trim();
  return s.length <= 30 && /^[+-]?\d+(\.\d+)?$/.test(s) ? toDecimal(s) : null;
}
const number = (xml: string, name: string) => amount(inside(xml, name));

/** Remises (−) et frais (+) écrits dans la ligne. */
function extras(settlement: string): D {
  let sum = toDecimal(0);
  for (const b of balises(settlement, "SpecifiedTradeAllowanceCharge", true)) {
    const v = number(b.contenu ?? "", "ActualAmount");
    if (v) sum = inside(b.contenu!, "Indicator").trim() === "true" ? sum.plus(v) : sum.minus(v);
  }
  return sum;
}

const day = (xml: string, name: string) =>
  /^\s*(\d{8})\s*$/.exec(inside(inside(xml, name), "DateTimeString"))?.[1] ?? null;
const cents = (d: D) => d.toDecimalPlaces(2, D.ROUND_HALF_UP);
/** Taux ou quantité pour un message : « 5,5 », « 1,25 ». */
const plain = (d: D) => d.toString().replace(".", ",");

type Say = (kind: FinanceFinding["kind"], status: FinanceStatus, message: string) => void;
type Same = (kind: FinanceFinding["kind"], what: string, found: D, written: D) => void;

/** Lignes d'article, chacune recalculée ; `whole` : toutes ont pu être lues. */
function* readLines(
  xml: string,
  say: Say,
): Morceaux<{ lines: FinanceReport["lines"]; sum: D; count: number; whole: boolean }> {
  const tired = compteur();
  // Lignes d'article. Un titre de groupe ou une ligne d'information n'entre pas dans la somme.
  const lines: FinanceReport["lines"] = [];
  let sum = toDecimal(0);
  let count = 0;
  let whole = true;
  for (const b of balises(xml, "IncludedSupplyChainTradeLineItem", true)) {
    const line = b.contenu ?? "";
    if (tired(line.length * 10)) yield;
    if (/^(GROUP|INFORMATION)$/.test(text(line, "LineStatusReasonCode"))) continue;
    if (++count > MOST_LINES) {
      whole = false;
      break;
    }
    const own = inside(line, "SpecifiedLineTradeSettlement");
    const net = inside(line, "NetPriceProductTradePrice");
    const [total, price, quantity] = [
      number(inside(own, "SpecifiedTradeSettlementLineMonetarySummation"), "LineTotalAmount"),
      number(net, "ChargeAmount"),
      number(line, "BilledQuantity"),
    ];
    if (!total) {
      whole = false;
      continue;
    }
    sum = sum.plus(total);
    // Prix donné pour 100 pièces ou pour 1 000 : la quantité est ramenée à ce lot.
    const per = number(net, "BasisQuantity") ?? toDecimal(1);
    if (!price || !quantity || per.isZero()) continue;
    lines.push({
      line: count,
      quantity: quantity.toString(),
      unitPrice: price.toString(),
      amount: total.toFixed(2),
      discountPct: null,
    });
    const found = cents(quantity.times(price).div(per)).plus(extras(own));
    if (close(found, total)) continue;
    const name = text(line, "Name").slice(0, 60);
    say(
      "ligne",
      "incoherent",
      `Ligne ${count}${name ? ` (${name})` : ""} : ${plain(quantity)} × ${plain(price)} donne ${fr(found)}, la facture électronique écrit ${fr(total)}`,
    );
  }
  return { lines, sum, count, whole };
}

/** TVA de chaque taux, recalculée sur sa base. */
function readVat(settlement: string, same: Same) {
  const vatByRate: { rate: string; amount: string }[] = [];
  let vatSum = toDecimal(0);
  let bases = toDecimal(0);
  for (const b of [...balises(settlement, "ApplicableTradeTax", true)].slice(0, 50)) {
    const row = b.contenu ?? "";
    const [base, calculated] = [number(row, "BasisAmount"), number(row, "CalculatedAmount")];
    if (!base || !calculated) continue;
    const rate = number(row, "RateApplicablePercent") ?? toDecimal(0);
    vatByRate.push({ rate: rate.toString(), amount: calculated.toFixed(2) });
    vatSum = vatSum.plus(calculated);
    bases = bases.plus(base);
    if (!rate.isZero() || !calculated.isZero())
      same("tva", `TVA à ${plain(rate)} % sur ${fr(base)}`, base.times(rate).div(100), calculated);
  }
  return { vatByRate, vatSum, bases };
}

/** Reste à payer, échéance, et montants bien écrits sur la page. */
function* checkPayment(xml: string, printed: string, ttc: D, say: Say, same: Same): Morceaux<void> {
  const settlement = inside(xml, "ApplicableHeaderTradeSettlement");
  const sums = inside(settlement, "SpecifiedTradeSettlementHeaderMonetarySummation");
  const due = number(sums, "DuePayableAmount");
  const paid = number(sums, "TotalPrepaidAmount") ?? toDecimal(0);
  const rounding = number(sums, "RoundingAmount") ?? toDecimal(0);
  if (due && !(due.eq(ttc) && paid.isZero()))
    same("ttc", `Reste à payer (déjà réglé : ${fr(paid)})`, ttc.minus(paid).plus(rounding), due);

  const issued = day(inside(xml, "ExchangedDocument"), "IssueDateTime");
  const expected = day(settlement, "DueDateDateTime");
  if (issued && expected && expected < issued)
    say("date", "a_verifier", "L'échéance est avant la date de la facture : à vérifier");

  // La page et les données peuvent être fabriquées séparément : on ne paie pas un montant que l'on n'a pas vu.
  yield;
  const seen = new Set(numbersOf(printed).map((n) => n.value.abs().toFixed(2)));
  for (const [what, v] of [
    ["Le total TTC", ttc],
    ["Le reste à payer", due],
  ] as const)
    if (v && !seen.has(v.abs().toFixed(2)) && !(what !== "Le total TTC" && v.eq(ttc)))
      say(
        "ttc",
        "a_verifier",
        `${what} de la facture électronique (${fr(v)}) n'est pas lu sur la page : comparez avant de payer`,
      );
}

/** Rapport d'une facture électronique, ou `null` si le fichier n'en est pas une. `printed` : texte lu sur les pages. */
export function* checkEInvoice(xml: string, printed: string): Morceaux<FinanceReport | null> {
  if (!/<(?:\w+:)?CrossIndustryInvoice\b/.test(xml.slice(0, 20_000))) return null;
  const settlement = inside(xml, "ApplicableHeaderTradeSettlement");
  const sums = inside(settlement, "SpecifiedTradeSettlementHeaderMonetarySummation");
  const ttc = number(sums, "GrandTotalAmount");
  if (!ttc) return null;
  yield;

  const findings: FinanceFinding[] = [];
  let hidden = 0;
  const say: Say = (kind, status, message) => {
    if (status === "ok" || findings.length < MOST_FINDINGS)
      findings.push({ kind, status, line: null, source: "", message });
    else hidden++;
  };
  const same: Same = (kind, what, found, written) =>
    close(cents(found), written)
      ? say(kind, "ok", `${what} : juste (${fr(written)})`)
      : say(kind, "incoherent", `${what} : ${fr(found)} par le calcul, ${fr(written)} dans la facture électronique`);

  const { lines, sum, count, whole } = yield* readLines(xml, say);

  const lineTotal = number(sums, "LineTotalAmount");
  const ht = number(sums, "TaxBasisTotalAmount");
  if (count && whole && lineTotal) same("total_ht", "Somme des lignes", sum, lineTotal);
  if (lineTotal && ht) {
    const less = number(sums, "AllowanceTotalAmount") ?? toDecimal(0);
    const more = number(sums, "ChargeTotalAmount") ?? toDecimal(0);
    if (!less.isZero() || !more.isZero() || !lineTotal.eq(ht))
      same("total_ht", "Lignes, remises et frais = total HT", lineTotal.minus(less).plus(more), ht);
  }

  // TVA : une ligne par taux, puis le total. Il peut être écrit une seconde fois dans une autre monnaie.
  const currency = text(settlement, "InvoiceCurrencyCode").slice(0, 3);
  const taxes = [...balises(sums, "TaxTotalAmount", true)].slice(0, 10);
  const tax = taxes.find((t) => currency && t.attributs.includes(`"${currency}"`)) ?? taxes[0];
  const vat = tax ? amount(tax.contenu ?? "") : null;
  const { vatByRate, vatSum, bases } = readVat(settlement, same);
  if (vatByRate.length && vat && (vatByRate.length > 1 || !vatSum.eq(vat))) same("tva", "Total de la TVA", vatSum, vat);
  if (vatByRate.length && ht && !close(bases, ht))
    say("tva", "incoherent", `Les bases de TVA font ${fr(bases)}, le total HT est de ${fr(ht)}`);
  if (ht && (vat || vatByRate.length)) same("ttc", "HT + TVA = TTC", ht.plus(vat ?? vatSum), ttc);

  yield* checkPayment(xml, printed, ttc, say, same);

  if (!findings.some((f) => f.status === "ok" || f.kind === "ligne"))
    say("ttc", "a_verifier", "Le total TTC est seul dans la facture électronique : aucun calcul n'a pu être vérifié");
  if (hidden)
    findings.push({ kind: "ligne", status: "a_verifier", line: null, source: "", message: `${hidden} autres écarts` });
  const worst = (s: FinanceStatus) => findings.some((f) => f.status === s);
  return {
    findings,
    lines,
    totals: {
      ht: ht?.toFixed(2) ?? null,
      tva: (vat ?? (vatByRate.length ? vatSum : null))?.toFixed(2) ?? null,
      ttc: ttc.toFixed(2),
      vatByRate,
    },
    currencies: currency ? [currency] : [],
    verdict: worst("incoherent") ? "incoherent" : worst("a_verifier") ? "a_verifier" : "ok",
  };
}
