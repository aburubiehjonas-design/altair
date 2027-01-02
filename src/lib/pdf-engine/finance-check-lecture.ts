/** Vérification d'un document financier : lecture ligne par ligne. */
import { type D, toDecimal } from "@/lib/finance/decimal";
import { parseFrenchAmount } from "@/lib/maintenance/invoice-text";
import {
  fr,
  confusableNumber,
  numbersOf,
  descriptionRows,
  pricedLikeArticle,
  LABEL,
  OTHER_NET,
  OTHER_TOTAL,
  SIDE_TOTAL,
  TAX_INCLUDED,
  LESS,
  MORE,
  VAT_ALONE,
  IDENTITY,
  isNotSold,
  PHONE,
  RATE,
  lastAmount,
  TIME,
  DATE_RE,
  matchBeforeVat,
  AMOUNT_ALONE,
  isTotalName,
  amountCells,
  stackedTotals,
  MAX_LINE_NUMBERS,
  VAT_RATES,
  type TriesLeft,
  matchLine,
  matchEuroDiscount,
  matchPlainDiscount,
  unglued,
  rateAsQuantity,
  rateColumns,
  writtenDiscount,
  type Matched,
  type Num,
  type Lu,
} from "./finance-check-commun";

/** Caractères confondus dans un nombre (« 1O,00 »). */
function caracteresConfondus(lu: Lu, src: string, n: number) {
  const { findings } = lu;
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
}

/**
 * Ligne d'un tableau de TVA, quel que soit l'ordre de ses colonnes : « 20 %  653,14  130,63 », « 653,14  20 %  130,63 »,
 * avec un code devant (« 3  20 %  … ») ou le TTC au bout. Le taux est le nombre suivi de %, sinon un taux légal.
 */
function lireTauxDeTva(src: string): { rate: D; base: D; amount: D } | null {
  if (/\p{L}/u.test(src.replace(/EUR/g, "").replace(/^[A-Z]\s/, ""))) return null;
  const nums = numbersOf(src);
  if (nums.length < 3 || nums.length > 5) return null;
  const percent = nums.findIndex((x) => /^\s*%/.test(src.slice(x.index + x.raw.length)));
  // Un code (« 1 ») n'a pas de décimale et n'est pas un taux légal.
  const legal = nums.findIndex((x) => VAT_RATES.some((v) => v.eq(x.value)));
  const at = percent >= 0 ? percent : legal >= 0 ? legal : 0;
  const rate = nums[at]!.value;
  if (rate.isNegative() || rate.gt(99)) return null;
  const others = nums.filter((_, i) => i !== at);
  if (others.length > 2 && /^\d$/.test(others[0]!.raw)) others.shift();
  if (others.length < 2) return null;
  // La TVA est plus petite que sa base, elle-même plus petite que le TTC.
  const [amount, base] = others.map((x) => x.value).sort((x, y) => x.abs().comparedTo(y.abs()));
  return { rate, base: base!, amount: amount! };
}

/** Nombres d'une ligne d'article sans le code ou le taux de TVA écrit après son montant (« 1  27,14  27,14  3 »). */
function sansCodeDeTva(nums: ReturnType<typeof numbersOf>): ReturnType<typeof numbersOf> {
  const cents = (i: number) => /[.,]\d{2,4}$/.test(nums.at(i)?.raw ?? "");
  const last = nums.at(-1);
  const code = last && !cents(-1) && (/^\d$/.test(last.raw) || VAT_RATES.some((v) => v.eq(last.value)));
  return code && nums.length >= 4 && cents(-2) && cents(-3) ? nums.slice(0, -1) : nums;
}

/** « Subtotal 100.00 », « Total à régler 120,00 », « Imponibile 100,00 » : un nom de total seul avec son montant. */
function lireAutreTotal(lu: Lu, src: string, n: number): boolean {
  const net = OTHER_NET.test(src);
  if (!net && (!OTHER_TOTAL.test(src) || SIDE_TOTAL.test(src))) return false;
  const nums = numbersOf(src);
  const only = nums[0];
  if (nums.length !== 1 || !/[.,]\d{2}$/.test(only!.raw) || RATE.test(src)) return false;
  if (!net) lu.grands.push({ value: only!.value, line: n });
  else if (!lu.ht) {
    lu.ht = only!.value;
    lu.htLine = n;
  }
  return true;
}

/** Total, TVA ou net à payer ; vrai si la ligne en était un. */
function lireTotal(lu: Lu, src: string, n: number): boolean {
  const { vat, vatAlone } = lu;
  // Tableau de TVA : « 5,50 %   60,00   3,30 » sous un titre « Taux, base, montant ».
  if (/\b(?:taux|base)\b/i.test(src) && LABEL.tva.test(src) && !/\d[.,]\d{2}(?!\d)/.test(src)) {
    lu.vatTable = true;
    return true;
  }
  const row = lu.vatTable ? lireTauxDeTva(src) : null;
  if (row) {
    vat.push({ ...row, line: n, source: src });
    return true;
  }
  if (LABEL.du.test(src)) {
    const v = lastAmount(src);
    if (v) lu.due = { value: v, line: n };
    return true;
  }
  if (LABEL.ttc.test(src) || TAX_INCLUDED.test(src)) {
    const v = lastAmount(src);
    if (v) {
      lu.ttc = v;
      lu.ttcLine = n;
    }
    return true;
  }
  if (LABEL.ht.test(src)) {
    const v = lastAmount(src);
    if (v) {
      lu.ht = v;
      lu.htLine = n;
    }
    return true;
  }
  if (LABEL.tva.test(src)) {
    const rate = src.match(RATE);
    // Le taux est retiré à sa place, pas d'après sa valeur : « TVA 20,00 % 20,00 » perdait aussi son montant (C19-195).
    const nums = numbersOf(src).filter((x) => !rate || x.index !== rate.index);
    const amount = nums.length ? nums[nums.length - 1]!.value : null;
    if (rate && amount) {
      const base = nums.length >= 2 ? nums[nums.length - 2]!.value : null;
      vat.push({ rate: toDecimal(parseFrenchAmount(rate[1]!) ?? "0"), amount, base, line: n, source: src });
    } else if (amount && /total/i.test(src)) lu.tvaTotal = amount;
    else if (amount && VAT_ALONE.test(src)) vatAlone.push(amount);
    return true;
  }
  return lireAutreTotal(lu, src, n);
}

/** Frais, remise, acompte ou consigne ; vrai si la ligne est entièrement comprise ainsi. */
function lireSupplement(lu: Lu, src: string, n: number): boolean {
  const { extras, left } = lu;
  if (LESS.test(src) || MORE.test(src)) {
    const less = LESS.test(src);
    const plain = src.replace(DATE_RE, " ");
    const known = matchLine(plain, numbersOf(plain), left);
    if (!known && !less && pricedLikeArticle(plain)) return false;
    const v = known ? null : lastAmount(plain);
    if (v && /\d[.,]\d{2}(?!\d)/.test(plain)) {
      extras.push({ value: less ? v.abs().negated() : v, line: n });
      return true;
    }
    const pct = known || v ? null : RATE.exec(plain);
    if (less && pct && lu.articles) {
      const rate = toDecimal(parseFrenchAmount(pct[1]!) ?? "0");
      extras.push({ value: lu.articleSum.times(rate).dividedBy(100).toDecimalPlaces(2).negated(), line: n });
      return true;
    }
    // Consigne écrite comme un article : elle n'est pas toujours comprise dans le total HT.
    if (known && /consigne|emballage/i.test(src)) {
      const amount = numbersOf(plain).at(-1)!.value;
      extras.push({ value: amount.negated(), line: n }, { value: amount, line: n });
    }
  }
  return false;
}

/** Ligne d'article qui ne tombe pas juste : une lecture qui la rendrait juste est proposée, jamais appliquée. */
function ligneFausse(lu: Lu, src: string, n: number, clean: string, nums: ReturnType<typeof numbersOf>) {
  const { findings, left } = lu;
  const amount = nums[nums.length - 1]!;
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
    const other = numbersOf(fixedLine).at(-1)!.value.minus(amount.value);
    if (!other.isZero()) lu.misread.push({ value: other, line: n });
    signalerRelecture(lu, src, n, fixedLine);
    return;
  }
  const before = nums.slice(0, -1);
  if (before.length >= 2) {
    const q = before[before.length - 2]!.value,
      pu = before[before.length - 1]!.value;
    // « 171625 » là où tout montant a ses centimes : la virgule manque, et un chiffre est mal lu.
    const priced = before.findLastIndex((x) => /[.,]\d{2}$/.test(x.raw));
    if (/^\d{4,7}$/.test(amount.raw) && priced > 0) {
      const due = before[priced - 1]!.value.times(before[priced]!.value).toDecimalPlaces(2);
      lu.misread.push({ value: due.minus(amount.value), line: n });
    }
    findings.push({
      kind: "ligne",
      status: "a_verifier",
      line: n,
      source: src,
      message: `Aucune combinaison quantité × prix ne donne ${fr(amount.value)} (ex. ${String(q).replace(".", ",")} × ${fr(pu)} = ${fr(q.times(pu).toDecimalPlaces(2))})`,
    });
  }
}

/** « 32:07 » au bout d'une ligne d'article n'est pas une heure si 32,07 la rend juste : virgule lue deux-points, à relire. */
function deuxPoints(lu: Lu, src: string, n: number): boolean {
  const fixed = unglued(src).replace(/(\d{1,3}):(\d{2})(?=\s*€?\s*$)/, "$1,$2");
  const found = fixed !== unglued(src) && matchLine(fixed, numbersOf(fixed), lu.left);
  if (!found) return false;
  lu.articles++;
  lu.articleSum = lu.articleSum.plus(found.amount);
  signalerRelecture(lu, src, n, fixed);
  return true;
}

function signalerRelecture(lu: Lu, src: string, n: number, line: string) {
  const suggestion = line.trim().replace(/\s+/g, " ");
  const message = `Cohérente seulement si la ligne se lit « ${suggestion} »`;
  lu.findings.push({ kind: "ligne", status: "a_verifier", line: n, source: src, message, suggestion });
}

/** Un libellé et son montant : retenu à part, il ne compte que si la somme des lignes le réclame. */
function ligneSansCalcul(lu: Lu, src: string, n: number, nums: ReturnType<typeof numbersOf>) {
  const amount = nums.at(-1);
  if (!amount || !/[.,]\d{2}$/.test(amount.raw) || amount.value.isZero() || IDENTITY.test(src) || isNotSold(src))
    return;
  // « S/tot. » mal lu : un montant égal à tout ce qui précède est sans doute un sous-total.
  const before = lu.articleSum.plus(lu.bareSum);
  const running = !before.isZero() && [before, lu.articleSum].some((s) => s.eq(amount.value));
  lu.bareSum = lu.bareSum.plus(amount.value);
  const other = nums.length === 2 ? nums[0]! : null;
  const half = !!other && !other.value.eq(amount.value) && !/^(?:19|20)\d{2}$/.test(other.raw);
  lu.bare.push({ value: amount.value, line: n, half, running });
}

/** La remise écrite dans sa colonne doit être celle qui rend la ligne juste ; `forgotten` : elle n'est pas déduite. */
function avecRemise(lu: Lu, line: string, nums: Num[], found: Matched | null) {
  const wrong = found && rateAsQuantity(line, nums, found, lu.rateColumns);
  if (wrong) {
    const others = nums.filter((x) => x !== wrong);
    return { matched: matchLine(line, others, lu.left, [wrong.value]), forgotten: null };
  }
  const written = found && writtenDiscount(line, nums, found, lu.rateColumns);
  if (!written || found.less || found.discount?.eq(written.value.abs())) return { matched: found, forgotten: null };
  const rate = written.value.abs();
  if (lu.rateColumns?.euro && !found.discount) return { matched: found, forgotten: rate };
  const others = nums.filter((x) => x !== written);
  const matched = matchLine(line, others, lu.left, [rate]) ?? (found.discount ? null : found);
  return { matched, forgotten: matched === found ? rate : null };
}

/** Ligne d'article : quantité × prix (− remise) = montant. */
function lireArticle(lu: Lu, src: string, n: number) {
  const { findings, lines, left } = lu;
  // Ligne d'article : du texte puis au moins trois nombres ; on cherche quantité × prix (− remise) = montant.
  // Les dates sont retirées avant (« 12/12/2026 » n'est pas une quantité), les heures aussi.
  const written = src.replace(DATE_RE, " ").replace(TIME, " ").replace(PHONE, " ");
  const clean = unglued(written);
  const nums = sansCodeDeTva(numbersOf(clean));
  if (!/\p{L}{3,}/u.test(clean)) return;
  if (deuxPoints(lu, src, n)) return;
  if (nums.length < 3) return ligneSansCalcul(lu, src, n, nums);
  const amount = nums[nums.length - 1]!;
  const euro = lu.rateColumns?.euro;
  const found =
    (euro ? matchEuroDiscount(clean, nums, left) : null) ??
    matchLine(clean, nums, left, euro ? [null] : undefined) ??
    matchBeforeVat(clean, nums, left) ??
    (lu.rateColumns && !euro ? matchPlainDiscount(clean, nums, left) : null);
  // « 10 % » est ici la colonne de TVA, pas une remise : la ligne ne tombe juste que par erreur.
  const vatRate = !lu.discounts && VAT_RATES.some((v) => found?.discount?.eq(v));
  const { matched, forgotten } = avecRemise(lu, clean, nums, vatRate ? null : found);
  // Numéro de SIRET, de GLN ou code-barres : ni une quantité, ni un prix. Sans montant au bout, ce n'est pas un article.
  const long = nums.slice(-3).some((x) => /^\d{8,}$/.test(x.raw));
  const noAmount = amount.value.isZero() || (long && !/[.,]\d{2}$/.test(amount.raw));
  if (!matched && (noAmount || IDENTITY.test(src))) return;
  lu.articles++;
  lu.articleSum = lu.articleSum.plus(matched?.amount ?? amount.value);
  if (matched) {
    lines.push({
      line: n,
      quantity: matched.q.toString(),
      unitPrice: matched.pu.toFixed(2),
      amount: matched.amount.toFixed(2),
      discountPct: matched.discount ? matched.discount.toString() : null,
    });
    if (forgotten) {
      const euro = `Remise de ${fr(forgotten)} € écrite mais pas déduite de ${fr(matched.amount)}`;
      const due = matched.amount.times(toDecimal(100).minus(forgotten)).dividedBy(100).toDecimalPlaces(2);
      const percent = `Remise de ${String(forgotten).replace(".", ",")} % écrite mais pas déduite : ${fr(due)} attendu au lieu de ${fr(matched.amount)}`;
      findings.push({
        kind: "ligne",
        status: "a_verifier",
        line: n,
        source: src,
        message: lu.rateColumns?.euro ? euro : percent,
      });
      return;
    }
    findings.push({ kind: "ligne", status: "ok", line: n, source: src, message: "Quantité × prix = montant" });
    return;
  }
  if (!long) ligneFausse(lu, src, n, clean, nums);
}

/** Lit une ligne du document. */
function lireLigne(lu: Lu, row: string, n: number): void {
  const src = row.trim();
  if (!src) return;
  caracteresConfondus(lu, src, n);
  if (lireTotal(lu, src, n) || lireSupplement(lu, src, n)) return;
  if (!lu.notes.has(n)) lireArticle(lu, src, n);
}

/** Lit tout le document, y compris les totaux présentés en tableau ou en colonnes. */
export function lireDocument(text: string, left: TriesLeft): Lu {
  const rows = text.split(/\r?\n/);
  const lu: Lu = {
    rows,
    left,
    findings: [],
    lines: [],
    ht: null,
    ttc: null,
    tvaTotal: null,
    vat: [],
    htLine: 0,
    ttcLine: 0,
    grands: [],
    articles: 0,
    articleSum: toDecimal(0),
    due: null,
    extras: [],
    bare: [],
    bareSum: toDecimal(0),
    misread: [],
    vatAlone: [],
    vatTable: false,
    notes: descriptionRows(rows),
    rateColumns: null,
    discounts: !LABEL.tva.test(text) || /\brem(?:ise|\.|\s*%)|rabais|ristourne|r[ée]duc|promo|\bdisc/i.test(text),
  };
  for (const row of rows) if ((lu.rateColumns = rateColumns(row))) break;
  const taken = new Set<number>();
  const pair = (name: string, amount: string, at: number) =>
    lireLigne(lu, `${LABEL.tva.test(name) && !RATE.test(name) ? "Total TVA" : name} ${amount}`, at + 1);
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
    if (!names || !values || values.length !== names.length) return lireLigne(lu, row, i + 1);
    taken.add(next);
    names.forEach((name, k) => pair(name, values[k]!, next));
  });
  return lu;
}
