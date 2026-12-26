/**
 * ALTAÏR PDF : vérification mathématique d'un document financier lu (facture, ticket, bon de livraison), v0.664.
 * Règle pure, sans base ni moteur : calcul exact en décimal (`toDecimal`, jamais de flottant JavaScript).
 *
 * Contrôles : quantité × prix unitaire = montant de ligne (remise en % comprise), somme des lignes = total HT, HT + TVA =
 * TTC, TVA = HT × taux pour chaque taux lu, dates réelles et dans l'ordre (échéance après émission), une seule devise,
 * caractères confondus par la lecture (O/0, I/l/1, S/5, B/8) dans les nombres.
 *
 * Rien n'est jamais corrigé : la valeur lue reste affichée, une correction possible est seulement proposée et l'écart
 * demande une vérification humaine. Partagé par tous les modules (Achats › contrôle des factures, Finance, Marketing).
 */
import { DomainError } from "@/lib/errors";
import { D, toDecimal } from "@/lib/finance/decimal";
import { parseFrenchAmount } from "@/lib/maintenance/invoice-text";

export type FinanceStatus = "ok" | "a_verifier" | "incoherent";

export interface FinanceFinding {
  kind: "ligne" | "total_ht" | "tva" | "ttc" | "date" | "devise" | "caractere";
  status: FinanceStatus;
  /** Ligne du texte lu (1..n), pour retrouver le passage source. */
  line: number | null;
  /** Passage source, tel que lu. */
  source: string;
  message: string;
  /** Correction proposée (jamais appliquée). */
  suggestion?: string;
}

export interface FinanceReport {
  findings: FinanceFinding[];
  lines: { line: number; quantity: string; unitPrice: string; amount: string; discountPct: string | null }[];
  totals: { ht: string | null; tva: string | null; ttc: string | null; vatByRate: { rate: string; amount: string }[] };
  currencies: string[];
  verdict: FinanceStatus;
}

const CENT = toDecimal("0.01");
const close = (a: D, b: D, tol = CENT) => a.minus(b).abs().lte(tol);

/** Montant pour un message : 2 décimales, virgule française. */
const fr = (d: D) => d.toFixed(2).replace(".", ",");

/** Remplacements des confusions de lecture dans un nombre (O→0, I/l/|→1, S→5, B→8, Z→2). */
const CONFUSABLES: Record<string, string> = {
  O: "0",
  o: "0",
  D: "0",
  I: "1",
  l: "1",
  "|": "1",
  S: "5",
  s: "5",
  B: "8",
  Z: "2",
};

/** Un mot qui ressemble à un nombre abîmé par la lecture (au moins 2 chiffres et une lettre confondue). */
export function confusableNumber(token: string): string | null {
  if (!/[0-9]/.test(token) || !/[OoDIl|SsBZ]/.test(token)) return null;
  if (!/^[0-9OoDIl|SsBZ]+([.,][0-9OoDIl|SsBZ]{2})?$/.test(token)) return null;
  if ((token.match(/[0-9]/g) ?? []).length < 2) return null;
  const fixed = token.replace(/[OoDIl|SsBZ]/g, (c) => CONFUSABLES[c] ?? c);
  return fixed !== token ? fixed : null;
}

/** Un « - » collé au nombre est un signe ; « 16-20 » ou « F-2026 » n'en porte pas. « 1,320.00 » : écriture anglaise. */
const NUM_TOKEN =
  /(?<![\p{L}\d]|[\p{L}\d][-−])((?:(?<![^\s(])[-−])?(?:\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,3}(?:[  .]\d{3})+(?:,\d{1,3})?|\d+(?:[.,]\d{1,3})?))(?![\p{L}\d])/gu;

function numbersOf(line: string): { raw: string; value: D; index: number }[] {
  const out: { raw: string; value: D; index: number }[] = [];
  for (const m of line.matchAll(NUM_TOKEN)) {
    const minus = /^[-−]/.test(m[1]!);
    const raw = m[1]!.slice(minus ? 1 : 0);
    // 3 décimales tolérées pour les quantités (1,250 kg) ; les montants passent par parseFrenchAmount.
    const three = /^\d+[.,]\d{3}$/.test(raw);
    const english = /^\d{1,3}(,\d{3})+\.\d{2}$/.test(raw);
    const norm = english ? raw.replaceAll(",", "") : three ? raw.replace(",", ".") : parseFrenchAmount(raw);
    if (norm == null) continue;
    try {
      const value = toDecimal(norm);
      out.push({ raw, value: minus ? value.negated() : value, index: (m.index ?? 0) + (minus ? 1 : 0) });
    } catch {
      /* nombre illisible */
    }
  }
  return out;
}

const LABEL = {
  ht: /\b(total\s*h\.?\s*t\.?|montant\s*h\.?\s*t\.?|total\s+hors\s+taxes?|sous[- ]total\s*h\.?t\.?|net\s+h\.?t\.?)\b/i,
  ttc: /\b(total\s*t\.?\s*t\.?\s*c\.?|montant\s*t\.?t\.?c\.?|total\s+toutes\s+taxes)\b/i,
  tva: /\b(t\.?v\.?a\.?|vat)\b/i,
  du: /\b(net\s+[àa]\s+payer|total\s+[àa]\s+payer|reste\s+[àa]\s+payer|solde\s+(?:d[ûu]|[àa]\s+payer))/i,
};
/** Ce qui s'ajoute ou se retranche entre les lignes et les totaux d'une facture. */
const LESS = /\b(remise|rabais|ristourne|escompte|acompte|arrhes|avoir|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;
const MORE =
  /\b(frais|port|livraison|transport|participation|[ée]co[- ]?(?:contribution|participation|taxe)|consignes?|emballages?|droits|accises?|vignette|s[ée]curit[ée]\s+sociale|timbre|gazole|surcharge)\b/i;
/** « TVA 4,00 », « Montant de la TVA : 4,00 € » : rien d'autre sur la ligne, sinon ce n'est pas un montant de TVA. */
const VAT_ALONE =
  /^(?:dont\s+|montant\s+(?:de\s+(?:la\s+)?)?)?t\.?v\.?a\.?\s*:?\s*[-−]?\d[\d\s.,]*[.,]\d{2}\s*(?:€|EUR)?$/i;
const NO_VAT = /tva\s+non\s+applicable|293\s*B|exon[ée]r|autoliquidation/i;

/** Déjà versé : doit manquer au net à payer. */
const PAID = /\b(acompte|arrhes|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;

/** Lignes d'identité d'une société, pleines de nombres qui ne sont ni des quantités ni des prix. */
const IDENTITY = /\b(siret|siren|iban|bic|rcs|capital\s+(?:social|de)|t[ée]l(?:[ée]phone)?|fax)\b/i;
const PHONE = /(?:\+33\s?|\b0)[1-9](?:[ .-]?\d{2}){4}\b/g;

type Extra = { value: D; line: number };

/**
 * Quels frais, remises ou acomptes lus expliquent l'écart ? Les plus simples d'abord ; null si aucun. Règle pure. Dix
 * éléments au plus : au-delà, une combinaison tomberait juste par hasard.
 */
export function explainGap(gap: D, extras: Extra[]): Extra[] | null {
  const list = extras.slice(0, 10);
  let best: Extra[] | null = null;
  for (let mask = 1; mask < 1 << list.length; mask++) {
    const some = list.filter((_, i) => mask & (1 << i));
    if (best && some.length >= best.length) continue;
    if (
      close(
        some.reduce((t, x) => t.plus(x.value), toDecimal(0)),
        gap,
        toDecimal("0.02"),
      )
    )
      best = some;
  }
  return best;
}
const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;

const lastAmount = (line: string) => {
  const n = numbersOf(line).filter((x) => !RATE.test(line.slice(x.index, x.index + x.raw.length + 2)));
  return n.length ? n[n.length - 1]!.value : null;
};

const TIME = /\b\d{1,2}\s?[:hH]\s?\d{2}(?::\d{2})?\b/g;
const DATE_RE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
function validDate(d: number, m: number, y: number): boolean {
  const yy = y < 100 ? 2000 + y : y;
  const dt = new Date(Date.UTC(yy, m - 1, d));
  return dt.getUTCFullYear() === yy && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

type Matched = { q: D; pu: D; discount: D | null; amount: D };
const VAT_RATES = ["20", "10", "5.5", "2.1", "0"].map((x) => toDecimal(x));

/** Même recherche quand la dernière colonne porte le taux ou le code de TVA, après le montant. */
function matchBeforeVat(line: string, nums: { raw: string; value: D }[], left: TriesLeft): Matched | null {
  const last = nums.at(-1);
  const isCode = last && (VAT_RATES.some((v) => v.eq(last.value)) || /^\d$/.test(last.raw));
  return isCode ? matchLine(line, nums.slice(0, -1), left) : null;
}

const AMOUNT_ALONE = /^[-−]?\d[\d  .,]*[.,]\d{2}\s*(€|EUR)?$/;
const isTotalName = (row: string) =>
  row.trim().length < 40 && !/\s{2,}\S/.test(row.trim()) && Object.values(LABEL).some((re) => re.test(row));

/** Montants d'une ligne qui n'écrit rien d'autre, un par colonne ; null sinon. */
function amountCells(row: string): string[] | null {
  const cells = row
    .trim()
    .split(/\s{2,}|\t|\s*\|\s*/)
    .filter(Boolean);
  return cells.length >= 2 && cells.every((c) => AMOUNT_ALONE.test(c)) ? cells : null;
}

/** Totaux présentés en tableau : les noms sur une ligne, leurs montants dessous. */
function stackedTotals(row: string): string[] | null {
  if (/\d[.,]\d{2}(?!\d)|qt[ée]|quantit|d[ée]signation|libell|prix|\bp\.?\s?u\b|r[ée]f|taux|base/i.test(row))
    return null;
  const cells = row
    .trim()
    .split(/\s{2,}|\t|\s*\|\s*/)
    .filter(Boolean);
  const known = cells.filter((c) => Object.values(LABEL).some((re) => re.test(c)));
  return cells.length >= 2 && known.length >= 2 ? cells : null;
}

/** Une ligne de facture porte une dizaine de nombres : au-delà, ce n'en est pas une, et tout essayer prendrait des minutes. */
const MAX_LINE_NUMBERS = 40;

/** Texte le plus long lu comme une facture (environ deux cents pages). */
export const INVOICE_MAX_TEXT = 1_000_000;

/** Essais « quantité × prix » restants pour tout le document, partagés par ses lignes et ses relectures (C13-170). */
export type TriesLeft = { tries: number };
/** De quoi relire plus de cinq mille lignes toutes fausses à six nombres ; au-delà, le serveur se figerait des minutes. */
export const financeTries = (): TriesLeft => ({ tries: 500_000 });

/** Cherche quantité × prix unitaire (avec ou sans la remise en % lue sur la ligne) = dernier nombre de la ligne. */
function matchLine(line: string, nums: { raw: string; value: D }[], left: TriesLeft): Matched | null {
  if (nums.length < 3 || nums.length > MAX_LINE_NUMBERS) return null;
  const amount = nums[nums.length - 1]!.value;
  const before = nums.slice(0, -1);
  const pct = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
  const pctValue = pct ? parseFrenchAmount(pct[1]!) : null;
  const discounts: (D | null)[] = [null, ...(pctValue ? [toDecimal(pctValue)] : [])];
  for (const discount of discounts)
    for (let a = 0; a < before.length; a++)
      for (let b = a + 1; b < before.length; b++) {
        // Refusé en entier : une vérification arrêtée en route donnerait un faux « tout est juste ».
        if (--left.tries < 0)
          throw new DomainError(
            "Ce document contient trop de nombres pour une facture : gardez seulement ses pages, puis réessayez.",
          );
        const q = before[a]!.value,
          pu = before[b]!.value;
        if (q.isZero() || pu.isZero()) continue;
        let total = q.times(pu);
        if (discount) total = total.times(toDecimal(100).minus(discount)).dividedBy(100);
        // Avoir : le signe est tantôt sur la quantité, tantôt sur le montant seul.
        if (close(total.abs().toDecimalPlaces(2), amount.abs())) return { q, pu, discount, amount };
      }
  return null;
}

export function checkFinancialText(text: string, left = financeTries()): FinanceReport {
  const rows = text.split(/\r?\n/);
  const findings: FinanceFinding[] = [];
  const lines: FinanceReport["lines"] = [];
  let ht: D | null = null,
    ttc: D | null = null,
    tvaTotal: D | null = null;
  const vat: { rate: D; amount: D; base: D | null; line: number; source: string }[] = [];
  let htLine = 0,
    ttcLine = 0;
  let articles = 0;
  let articleSum: D = toDecimal(0);
  let due: { value: D; line: number } | null = null;
  const extras: Extra[] = [];

  /** « TVA 4,00 » ou « Montant TVA 4,00 », sans taux écrit. */
  const vatAlone: D[] = [];
  let vatTable = false;
  const read = (row: string, n: number): void => {
    const src = row.trim();
    if (!src) return;
    // Caractères confondus dans un nombre.
    for (const tok of src.split(/\s+/)) {
      const fix = confusableNumber(tok);
      if (fix)
        findings.push({
          kind: "caractere",
          status: "a_verifier",
          line: n,
          source: src,
          message: `« ${tok} » ressemble à un nombre mal lu`,
          suggestion: fix,
        });
    }
    // Tableau de TVA : « 5,50 %   60,00   3,30 » sous un titre « Taux, base, montant ».
    if (/\btaux\b/i.test(src) && LABEL.tva.test(src) && !/\d[.,]\d{2}(?!\d)/.test(src)) {
      vatTable = true;
      return;
    }
    const cells = vatTable ? /^(\d{1,2}(?:[.,]\d{1,2})?)\s*%?\s+(.+)$/.exec(src) : null;
    const amounts = cells && !/\p{L}/u.test(cells[2]!.replace(/EUR/g, "")) ? numbersOf(cells[2]!) : [];
    if (cells && amounts.length >= 2) {
      const rate = toDecimal(parseFrenchAmount(cells[1]!) ?? "0");
      const [a, b] = [amounts[0]!.value, amounts[1]!.value];
      const swapped = close(b.times(rate).dividedBy(100).toDecimalPlaces(2), a, toDecimal("0.02"));
      vat.push({ rate, amount: swapped ? a : b, base: swapped ? b : a, line: n, source: src });
      return;
    }
    if (LABEL.du.test(src)) {
      const v = lastAmount(src);
      if (v) due = { value: v, line: n };
      return;
    }
    if (LABEL.ttc.test(src)) {
      const v = lastAmount(src);
      if (v) {
        ttc = v;
        ttcLine = n;
      }
      return;
    }
    if (LABEL.ht.test(src)) {
      const v = lastAmount(src);
      if (v) {
        ht = v;
        htLine = n;
      }
      return;
    }
    if (LABEL.tva.test(src)) {
      const rate = src.match(RATE);
      // Le taux est retiré à sa place, pas d'après sa valeur : « TVA 20,00 % 20,00 » perdait aussi son montant (C19-195).
      const nums = numbersOf(src).filter((x) => !rate || x.index !== rate.index);
      const amount = nums.length ? nums[nums.length - 1]!.value : null;
      if (rate && amount) {
        const base = nums.length >= 2 ? nums[nums.length - 2]!.value : null;
        vat.push({ rate: toDecimal(parseFrenchAmount(rate[1]!) ?? "0"), amount, base, line: n, source: src });
      } else if (amount && /total/i.test(src)) tvaTotal = amount;
      else if (amount && VAT_ALONE.test(src)) vatAlone.push(amount);
      return;
    }
    if (LESS.test(src) || MORE.test(src)) {
      const less = LESS.test(src);
      const plain = src.replace(DATE_RE, " ");
      const known = matchLine(plain, numbersOf(plain), left);
      const v = known ? null : lastAmount(plain);
      if (v && /\d[.,]\d{2}(?!\d)/.test(plain)) {
        extras.push({ value: less ? v.abs().negated() : v, line: n });
        return;
      }
      const pct = known || v ? null : RATE.exec(plain);
      if (less && pct && articles) {
        const rate = toDecimal(parseFrenchAmount(pct[1]!) ?? "0");
        extras.push({ value: articleSum.times(rate).dividedBy(100).toDecimalPlaces(2).negated(), line: n });
        return;
      }
      // Consigne écrite comme un article : elle n'est pas toujours comprise dans le total HT.
      if (known && /consigne|emballage/i.test(src)) {
        const amount = numbersOf(plain).at(-1)!.value;
        extras.push({ value: amount.negated(), line: n }, { value: amount, line: n });
      }
    }
    // Ligne d'article : du texte puis au moins trois nombres ; on cherche quantité × prix (− remise) = montant.
    // Les dates sont retirées avant (« 12/12/2026 » n'est pas une quantité), les heures aussi.
    const clean = src.replace(DATE_RE, " ").replace(TIME, " ").replace(PHONE, " ");
    const nums = numbersOf(clean);
    if (nums.length < 3 || !/\p{L}{3,}/u.test(clean)) return;
    const amount = nums[nums.length - 1]!;
    const matched = matchLine(clean, nums, left) ?? matchBeforeVat(clean, nums, left);
    if (!matched && IDENTITY.test(src)) return;
    articles++;
    articleSum = articleSum.plus(matched?.amount ?? amount.value);
    if (matched) {
      lines.push({
        line: n,
        quantity: matched.q.toString(),
        unitPrice: matched.pu.toFixed(2),
        amount: matched.amount.toFixed(2),
        discountPct: matched.discount ? matched.discount.toString() : null,
      });
      findings.push({ kind: "ligne", status: "ok", line: n, source: src, message: "Quantité × prix = montant" });
      return;
    }
    // Même ligne avec les caractères confondus remplacés : cohérente ? On le propose, sans rien changer.
    const tokens = clean.split(/(\s+)/);
    // Un scan perd aussi la virgule : « 235 » pour « 2,35 ». Un seul nombre à la fois.
    // Chaque essai relit la ligne : au-delà d'une quarantaine de nombres, ce n'est plus une ligne de facture (C13-107).
    const whole = tokens.flatMap((t, i) => (/^\d{3,7}$/.test(t) ? [i] : []));
    const fixedLine = [
      tokens.map((t) => confusableNumber(t) ?? t).join(""),
      ...(Math.max(whole.length, nums.length) > MAX_LINE_NUMBERS ? [] : whole).map((i) =>
        tokens.with(i, `${tokens[i]!.slice(0, -2)},${tokens[i]!.slice(-2)}`).join(""),
      ),
    ].find((l) => l !== clean && matchLine(l, numbersOf(l), left));
    if (fixedLine) {
      findings.push({
        kind: "ligne",
        status: "a_verifier",
        line: n,
        source: src,
        message: `Cohérente seulement si la ligne se lit « ${fixedLine.trim().replace(/\s+/g, " ")} »`,
        suggestion: fixedLine.trim().replace(/\s+/g, " "),
      });
      return;
    }
    const before = nums.slice(0, -1);
    if (before.length >= 2) {
      const q = before[before.length - 2]!.value,
        pu = before[before.length - 1]!.value;
      findings.push({
        kind: "ligne",
        status: "a_verifier",
        line: n,
        source: src,
        message: `Aucune combinaison quantité × prix ne donne ${fr(amount.value)} (ex. ${String(q).replace(".", ",")} × ${fr(pu)} = ${fr(q.times(pu).toDecimalPlaces(2))})`,
      });
    }
  };
  const taken = new Set<number>();
  const pair = (name: string, amount: string, at: number) =>
    read(`${LABEL.tva.test(name) && !RATE.test(name) ? "Total TVA" : name} ${amount}`, at + 1);
  /** Totaux l'un sous l'autre, puis leurs montants l'un sous l'autre (cadre lu colonne par colonne). */
  const inColumns = (from: number): boolean => {
    // Un cadre de totaux tient en quelques lignes : ne pas relire tout le document à chaque ligne.
    const filled = rows.slice(from, from + 60).flatMap((x, j) => (x.trim() ? [from + j] : []));
    const count = filled.findIndex((j) => /\d[.,]\d{2}(?!\d)/.test(rows[j]!) || !isTotalName(rows[j]!));
    const amounts = filled.slice(count, 2 * count);
    if (count < 2 || amounts.length < count || !amounts.every((j) => AMOUNT_ALONE.test(rows[j]!.trim()))) return false;
    if (AMOUNT_ALONE.test(rows[filled[2 * count] ?? -1]?.trim() ?? "")) return false;
    amounts.forEach((j, k) => {
      taken.add(filled[k]!).add(j);
      pair(rows[filled[k]!]!.trim(), rows[j]!.trim(), j);
    });
    return true;
  };
  rows.forEach((row, i) => {
    if (taken.has(i) || (isTotalName(row) && inColumns(i))) return;
    const names = stackedTotals(row);
    let next = i + 1;
    while (names && next < rows.length && !rows[next]!.trim()) next++;
    const values = names && next < rows.length ? amountCells(rows[next]!) : null;
    if (!names || !values || values.length !== names.length) return read(row, i + 1);
    taken.add(next);
    names.forEach((name, k) => pair(name, values[k]!, next));
  });

  // Une TVA écrite en ligne puis reprise dans un tableau ne compte qu'une fois.
  const seen = new Map<string, (typeof vat)[number]>();
  for (const v of vat.splice(0)) {
    const key = `${v.rate}|${v.amount}`;
    const twin = seen.get(key);
    if (twin) twin.base ??= v.base;
    else {
      seen.set(key, v);
      vat.push(v);
    }
  }

  // Totaux.
  const htV = ht as D | null;
  const dueV = due as { value: D; line: number } | null;
  // Facture qui n'écrit que « Net à payer » : c'est alors son total TTC.
  const ttcV = (ttc as D | null) ?? dueV?.value ?? null;
  if (!ttc && dueV) ttcLine = dueV.line;
  const labels = (list: Extra[]) =>
    [...new Set(list.map((x) => x.line))]
      .map((l) => `« ${rows[l - 1]!.trim().replace(/\s+/g, " ").slice(0, 60)} »`)
      .join(" et ");
  if (articles && htV) {
    const sum = articleSum;
    const same = close(sum.abs(), htV.abs());
    const why = same ? null : explainGap(htV.minus(sum), extras);
    // Carte de restaurant, ticket : les prix des lignes sont déjà TTC.
    const taxed = !same && !why && ttcV && close(sum.abs(), ttcV.abs());
    findings.push(
      same || why || taxed
        ? {
            kind: "total_ht",
            status: "ok",
            line: htLine,
            source: rows[htLine - 1]!.trim(),
            message: taxed
              ? "Somme des lignes = total TTC (prix écrits TTC)"
              : why
                ? `Somme des lignes et ${labels(why)} = total HT`
                : "Somme des lignes = total HT",
          }
        : {
            kind: "total_ht",
            status: "incoherent",
            line: htLine,
            source: rows[htLine - 1]!.trim(),
            message: `Somme des lignes ${fr(sum)} ≠ total HT ${fr(htV)} (écart ${fr(sum.minus(htV))})`,
          },
    );
  }
  // Ticket de caisse : les montants rangés par taux sont souvent TTC. Admis si, réunis, ils font bien le total TTC.
  const bases = vat.flatMap((v) => (v.base ? [v.base] : []));
  const withTax =
    ttcV !== null &&
    bases.length === vat.length &&
    bases.length > 0 &&
    close(
      bases.reduce((s, b) => s.plus(b), toDecimal(0)),
      ttcV,
    );
  for (const v of vat) {
    const base = v.base ?? (vat.length === 1 ? htV : null);
    if (!base) continue;
    const expected = base
      .times(v.rate)
      .dividedBy(withTax ? toDecimal(v.rate).plus(100) : 100)
      .toDecimalPlaces(2);
    findings.push(
      close(expected, v.amount, toDecimal("0.02"))
        ? {
            kind: "tva",
            status: "ok",
            line: v.line,
            source: v.source,
            message: `TVA ${String(v.rate).replace(".", ",")} % = base × taux${withTax ? " (base TTC)" : ""}`,
          }
        : {
            kind: "tva",
            status: "incoherent",
            line: v.line,
            source: v.source,
            message: `TVA ${String(v.rate).replace(".", ",")} % lue ${fr(v.amount)}, calculée ${fr(expected)} sur ${fr(base)}`,
          },
    );
  }
  const vatRead =
    (tvaTotal as D | null) ??
    (vat.length || !vatAlone.length ? null : vatAlone.reduce((s, v) => s.plus(v), toDecimal(0)));
  const vatAdded = vat.reduce((s, v) => s.plus(v.amount), toDecimal(0));
  if (vatRead && vat.length > 1 && !close(vatAdded, vatRead, toDecimal("0.02")))
    findings.push({
      kind: "tva",
      status: "a_verifier",
      line: vat[0]!.line,
      source: vat[0]!.source,
      message: `TVA par taux ${fr(vatAdded)}, total de TVA lu ${fr(vatRead)}`,
    });
  const vatSum: D | null = vat.length ? vatAdded : vatRead;
  let inTtc: Extra[] = [];
  if (htV && ttcV && vatSum) {
    const expected = htV.plus(vatSum);
    const same = close(expected, ttcV, toDecimal("0.02"));
    const why = same ? null : explainGap(ttcV.minus(expected), extras);
    inTtc = why ?? [];
    findings.push(
      same || why
        ? {
            kind: "ttc",
            status: "ok",
            line: ttcLine,
            source: rows[ttcLine - 1]!.trim(),
            message: why ? `HT + TVA et ${labels(why)} = TTC` : "HT + TVA = TTC",
          }
        : {
            kind: "ttc",
            status: "incoherent",
            line: ttcLine,
            source: rows[ttcLine - 1]!.trim(),
            message: `HT ${fr(htV)} + TVA ${fr(vatSum)} = ${fr(expected)}, TTC lu ${fr(ttcV)}`,
          },
    );
  }

  // Ticket de caisse : TTC et une seule TVA, sans total HT écrit.
  const only = vat.length === 1 && !vat[0]!.base ? vat[0]! : null;
  if (!htV && ttcV && only) {
    const inside = ttcV.times(only.rate).dividedBy(only.rate.plus(100)).toDecimalPlaces(2);
    const same = close(inside, only.amount, toDecimal("0.02"));
    const rate = only.rate.toString().replace(".", ",");
    findings.push({
      kind: "tva",
      status: same ? "ok" : "a_verifier",
      line: only.line,
      source: only.source,
      message: same
        ? `TVA ${rate} % comprise dans le TTC`
        : `TVA ${rate} % lue ${fr(only.amount)}, ${fr(inside)} attendus dans un TTC de ${fr(ttcV)}`,
    });
  }

  if (htV && ttcV && !vatSum && NO_VAT.test(text))
    findings.push(
      close(htV, ttcV)
        ? {
            kind: "ttc",
            status: "ok",
            line: ttcLine,
            source: rows[ttcLine - 1]!.trim(),
            message: "Sans TVA : HT = TTC",
          }
        : {
            kind: "ttc",
            status: "incoherent",
            line: ttcLine,
            source: rows[ttcLine - 1]!.trim(),
            message: `Sans TVA, HT ${fr(htV)} devrait être égal au total ${fr(ttcV)}`,
          },
    );
  // TVA illisible : HT et TTC diffèrent sans que rien ne l'explique. « Tout est juste » serait faux (C19-195).
  if (htV && ttcV && !vatSum && !NO_VAT.test(text) && !close(htV, ttcV))
    findings.push({
      kind: "ttc",
      status: "a_verifier",
      line: ttcLine,
      source: rows[ttcLine - 1]!.trim(),
      message: `Montant de TVA non lu : le passage de ${fr(htV)} HT à ${fr(ttcV)} TTC n'a pas pu être vérifié`,
    });
  // Reste à payer : acompte retranché, consigne ajoutée.
  if (ttc && dueV) {
    const same = close(dueV.value, ttcV!, toDecimal("0.02"));
    const why = same ? null : explainGap(dueV.value.minus(ttcV!), extras);
    const paid = same
      ? extras.find((x) => !x.value.isZero() && !inTtc.includes(x) && PAID.test(rows[x.line - 1]!))
      : undefined;
    findings.push({
      kind: "ttc",
      status: (same || why) && !paid ? "ok" : "a_verifier",
      line: dueV.line,
      source: rows[dueV.line - 1]!.trim(),
      message: paid
        ? `Versement de ${fr(paid.value.abs())} écrit sur la facture mais non déduit du net à payer`
        : same
          ? "Net à payer = TTC"
          : why
            ? `TTC et ${labels(why)} = net à payer`
            : `Net à payer ${fr(dueV.value)}, TTC ${fr(ttcV!)} : rien sur la facture n'explique l'écart`,
    });
  }
  // Total nommé mais montant introuvable : un « ok » laisserait croire qu'il a été vérifié.
  const unread = [htV ? "" : "HT", ttcV ? "" : "TTC"].filter(
    (n) => n && rows.some((r) => LABEL[n === "HT" ? "ht" : "ttc"].test(r) && isTotalName(r) && !/\d/.test(r)),
  );
  if (unread.length && findings.some((f) => f.kind === "ligne"))
    findings.push({
      kind: "ttc",
      status: "a_verifier",
      line: null,
      source: "",
      message: `Total ${unread.join(" et ")} écrit sur le document mais montant non lu : à vérifier`,
    });
  if (!findings.some((f) => ["ligne", "total_ht", "tva", "ttc"].includes(f.kind)))
    findings.push({
      kind: "ttc",
      status: "a_verifier",
      line: null,
      source: "",
      message: "Aucun calcul n'a pu être vérifié : lignes ou totaux non reconnus dans ce document",
    });

  // Dates.
  const dates: { iso: string; line: number }[] = [];
  rows.forEach((row, i) => {
    for (const m of row.matchAll(DATE_RE)) {
      const d = Number(m[1]),
        mo = Number(m[2]),
        y = Number(m[3]);
      if (!validDate(d, mo, y))
        findings.push({
          kind: "date",
          status: "a_verifier",
          line: i + 1,
          source: row.trim(),
          message: `« ${m[0]} » n'est pas une date réelle`,
        });
      else
        dates.push({
          iso: `${y < 100 ? 2000 + y : y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
          line: i + 1,
        });
    }
  });
  const dueRow = rows.findIndex((r) => /[ée]ch[ée]ance|[àa]\s+payer\s+avant|due\s+date/i.test(r));
  const issued = rows.findIndex((r) => /date\s+(de\s+)?(facture|[ée]mission)|factur[ée]\s+le|invoice\s+date/i.test(r));
  if (dueRow >= 0 && issued >= 0) {
    const dDue = dates.find((d) => d.line === dueRow + 1),
      dIss = dates.find((d) => d.line === issued + 1);
    if (dDue && dIss && dDue.iso < dIss.iso)
      findings.push({
        kind: "date",
        status: "incoherent",
        line: dueRow + 1,
        source: rows[dueRow]!.trim(),
        message: "L'échéance est avant la date d'émission",
      });
  }

  // Devises.
  const currencies = [
    ...new Set(
      (text.match(/€|\bEUR\b|\$|\bUSD\b|£|\bGBP\b|\bCHF\b/g) ?? []).map((c) =>
        c === "€" || c === "EUR" ? "EUR" : c === "$" || c === "USD" ? "USD" : c === "£" || c === "GBP" ? "GBP" : c,
      ),
    ),
  ];
  if (currencies.length > 1)
    findings.push({
      kind: "devise",
      status: "a_verifier",
      line: null,
      source: currencies.join(", "),
      message: "Plusieurs devises dans le même document",
    });

  const verdict: FinanceStatus = findings.some((f) => f.status === "incoherent")
    ? "incoherent"
    : findings.some((f) => f.status === "a_verifier")
      ? "a_verifier"
      : "ok";
  return {
    findings,
    lines,
    totals: {
      ht: htV ? htV.toFixed(2) : null,
      tva: vatSum ? vatSum.toFixed(2) : null,
      ttc: ttcV ? ttcV.toFixed(2) : null,
      vatByRate: vat.map((v) => ({ rate: v.rate.toString(), amount: v.amount.toFixed(2) })),
    },
    currencies,
    verdict,
  };
}
