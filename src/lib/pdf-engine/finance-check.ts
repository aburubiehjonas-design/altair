/**
 * ALTAÏR PDF : vérification mathématique d'un document financier lu (facture, ticket, bon de livraison), v0.651.
 * Règle pure, sans base ni moteur : calcul exact en décimal (`toDecimal`, jamais de flottant JavaScript).
 *
 * Contrôles : quantité × prix unitaire = montant de ligne (remise en % comprise), somme des lignes = total HT, HT + TVA =
 * TTC, TVA = HT × taux pour chaque taux lu, dates réelles et dans l'ordre (échéance après émission), une seule devise,
 * caractères confondus par la lecture (O/0, I/l/1, S/5, B/8) dans les nombres.
 *
 * Rien n'est jamais corrigé : la valeur lue reste affichée, une correction possible est seulement proposée et l'écart
 * demande une vérification humaine. Partagé par tous les modules (Achats › contrôle des factures, Finance, Marketing).
 */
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

const NUM_TOKEN = /(?<![\p{L}\d])(\d{1,3}(?:[  .]\d{3})+(?:,\d{1,3})?|\d+(?:[.,]\d{1,3})?)(?![\p{L}\d])/gu;

function numbersOf(line: string): { raw: string; value: D; index: number }[] {
  const out: { raw: string; value: D; index: number }[] = [];
  for (const m of line.matchAll(NUM_TOKEN)) {
    const raw = m[1]!;
    // 3 décimales tolérées pour les quantités (1,250 kg) ; les montants passent par parseFrenchAmount.
    const three = /^\d+[.,]\d{3}$/.test(raw);
    const norm = three ? raw.replace(",", ".") : parseFrenchAmount(raw);
    if (norm == null) continue;
    try {
      out.push({ raw, value: toDecimal(norm), index: m.index ?? 0 });
    } catch {
      /* nombre illisible */
    }
  }
  return out;
}

const LABEL = {
  ht: /\b(total\s*h\.?\s*t\.?|montant\s*h\.?\s*t\.?|total\s+hors\s+taxes?|sous[- ]total\s*h\.?t\.?|net\s+h\.?t\.?)\b/i,
  ttc: /\b(total\s*t\.?\s*t\.?\s*c\.?|montant\s*t\.?t\.?c\.?|net\s+[àa]\s+payer|total\s+[àa]\s+payer|total\s+toutes\s+taxes)\b/i,
  tva: /\b(t\.?v\.?a\.?|vat)\b/i,
};
const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;

const lastAmount = (line: string) => {
  const n = numbersOf(line).filter((x) => !RATE.test(line.slice(x.index, x.index + x.raw.length + 2)));
  return n.length ? n[n.length - 1]!.value : null;
};

const DATE_RE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
function validDate(d: number, m: number, y: number): boolean {
  const yy = y < 100 ? 2000 + y : y;
  const dt = new Date(Date.UTC(yy, m - 1, d));
  return dt.getUTCFullYear() === yy && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Cherche quantité × prix unitaire (avec ou sans la remise en % lue sur la ligne) = dernier nombre de la ligne. */
function matchLine(line: string, nums: { raw: string; value: D }[]): { q: D; pu: D; discount: D | null } | null {
  if (nums.length < 3) return null;
  const amount = nums[nums.length - 1]!.value;
  const before = nums.slice(0, -1);
  const pct = line.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
  const pctValue = pct ? parseFrenchAmount(pct[1]!) : null;
  const discounts: (D | null)[] = [null, ...(pctValue ? [toDecimal(pctValue)] : [])];
  for (const discount of discounts)
    for (let a = 0; a < before.length; a++)
      for (let b = a + 1; b < before.length; b++) {
        const q = before[a]!.value,
          pu = before[b]!.value;
        if (q.isZero() || pu.isZero()) continue;
        let total = q.times(pu);
        if (discount) total = total.times(toDecimal(100).minus(discount)).dividedBy(100);
        if (close(total.toDecimalPlaces(2), amount)) return { q, pu, discount };
      }
  return null;
}

export function checkFinancialText(text: string): FinanceReport {
  const rows = text.split(/\r?\n/);
  const findings: FinanceFinding[] = [];
  const lines: FinanceReport["lines"] = [];
  let ht: D | null = null,
    ttc: D | null = null,
    tvaTotal: D | null = null;
  const vat: { rate: D; amount: D; base: D | null; line: number; source: string }[] = [];
  let htLine = 0,
    ttcLine = 0;
  const articleAmounts: D[] = [];

  rows.forEach((row, i) => {
    const n = i + 1;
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
      const nums = numbersOf(src).filter((x) => !rate || x.raw !== rate[1]);
      const amount = nums.length ? nums[nums.length - 1]!.value : null;
      if (rate && amount) {
        const base = nums.length >= 2 ? nums[nums.length - 2]!.value : null;
        vat.push({ rate: toDecimal(parseFrenchAmount(rate[1]!) ?? "0"), amount, base, line: n, source: src });
      } else if (amount && /total/i.test(src)) tvaTotal = amount;
      return;
    }
    // Ligne d'article : du texte puis au moins trois nombres ; on cherche quantité × prix (− remise) = montant.
    // Les dates sont retirées avant (« 12/12/2026 » n'est pas une quantité).
    const clean = src.replace(DATE_RE, " ");
    const nums = numbersOf(clean);
    if (nums.length < 3 || !/\p{L}{3,}/u.test(clean)) return;
    const amount = nums[nums.length - 1]!;
    articleAmounts.push(amount.value);
    const matched = matchLine(clean, nums);
    if (matched) {
      lines.push({
        line: n,
        quantity: matched.q.toString(),
        unitPrice: matched.pu.toFixed(2),
        amount: amount.value.toFixed(2),
        discountPct: matched.discount ? matched.discount.toString() : null,
      });
      findings.push({ kind: "ligne", status: "ok", line: n, source: src, message: "Quantité × prix = montant" });
      return;
    }
    // Même ligne avec les caractères confondus remplacés : cohérente ? On le propose, sans rien changer.
    const fixedLine = clean
      .split(/(\s+)/)
      .map((t) => confusableNumber(t) ?? t)
      .join("");
    const fixedMatch = fixedLine !== clean ? matchLine(fixedLine, numbersOf(fixedLine)) : null;
    if (fixedMatch) {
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
  });

  // Totaux.
  const htV = ht as D | null,
    ttcV = ttc as D | null;
  if (articleAmounts.length && htV) {
    const sum = articleAmounts.reduce((s, a) => s.plus(a), toDecimal(0));
    findings.push(
      close(sum, htV)
        ? {
            kind: "total_ht",
            status: "ok",
            line: htLine,
            source: rows[htLine - 1]!.trim(),
            message: "Somme des lignes = total HT",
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
  for (const v of vat) {
    const base = v.base ?? (vat.length === 1 ? htV : null);
    if (!base) continue;
    const expected = base.times(v.rate).dividedBy(100).toDecimalPlaces(2);
    findings.push(
      close(expected, v.amount, toDecimal("0.02"))
        ? {
            kind: "tva",
            status: "ok",
            line: v.line,
            source: v.source,
            message: `TVA ${String(v.rate).replace(".", ",")} % = base × taux`,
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
  const vatSum: D | null = vat.length
    ? vat.reduce((s, v) => s.plus(v.amount), toDecimal(0))
    : ((tvaTotal as D | null) ?? null);
  if (htV && ttcV && vatSum) {
    const expected = htV.plus(vatSum);
    findings.push(
      close(expected, ttcV, toDecimal("0.02"))
        ? { kind: "ttc", status: "ok", line: ttcLine, source: rows[ttcLine - 1]!.trim(), message: "HT + TVA = TTC" }
        : {
            kind: "ttc",
            status: "incoherent",
            line: ttcLine,
            source: rows[ttcLine - 1]!.trim(),
            message: `HT ${fr(htV)} + TVA ${fr(vatSum)} = ${fr(expected)}, TTC lu ${fr(ttcV)}`,
          },
    );
  }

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
  const due = rows.findIndex((r) => /[ée]ch[ée]ance|[àa]\s+payer\s+avant|due\s+date/i.test(r));
  const issued = rows.findIndex((r) => /date\s+(de\s+)?(facture|[ée]mission)|factur[ée]\s+le|invoice\s+date/i.test(r));
  if (due >= 0 && issued >= 0) {
    const dDue = dates.find((d) => d.line === due + 1),
      dIss = dates.find((d) => d.line === issued + 1);
    if (dDue && dIss && dDue.iso < dIss.iso)
      findings.push({
        kind: "date",
        status: "incoherent",
        line: due + 1,
        source: rows[due]!.trim(),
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
