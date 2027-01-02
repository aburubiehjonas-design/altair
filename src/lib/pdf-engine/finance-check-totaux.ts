/** Vérification d'un document financier : totaux, TVA et net à payer. */
import { D, toDecimal } from "@/lib/finance/decimal";
import { pluriel } from "@/lib/format/pluriel";
import {
  close,
  fr,
  LABEL,
  NO_VAT,
  PAID,
  PAYABLE,
  type Extra,
  explainGap,
  isTotalName,
  type Lu,
} from "./finance-check-commun";

/**
 * Le total de la facture parmi ceux nommés autrement : le dernier « à régler », sinon celui qui tombe juste, sinon le
 * dernier. Un total à payer faux n'est donc jamais caché par un autre, juste.
 */
function autreTotal(lu: Lu) {
  const payable = lu.grands.findLast((g) => PAYABLE.test(lu.rows[g.line - 1]!));
  if (payable) return payable;
  const sum = (list: D[]) => list.reduce((s, x) => s.plus(x), toDecimal(0));
  const vat = lu.vat.length ? sum(lu.vat.map((v) => v.amount)) : (lu.tvaTotal ?? sum(lu.vatAlone));
  const due = lu.ht ? [lu.ht.plus(vat)] : [lu.articleSum.plus(vat), lu.articleSum];
  return lu.grands.findLast((g) => due.some((d) => close(d, g.value, toDecimal("0.02")))) ?? lu.grands.at(-1) ?? null;
}

/** Totaux lus, une TVA écrite deux fois ne comptant qu'une fois. */
export function totauxLus(lu: Lu) {
  const { rows, vat } = lu;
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
  const htV = lu.ht;
  const dueV = lu.due;
  // Facture qui n'écrit que « Net à payer » : c'est alors son total TTC.
  // « Total 120,00 » après le total HT : le TTC, sauf s'il le répète.
  const other = autreTotal(lu);
  const grand = htV && other && other.line > lu.htLine && !close(other.value, htV) ? other : null;
  const last = dueV ?? grand;
  const ttcV = lu.ttc ?? last?.value ?? null;
  const ttcLine = !lu.ttc && last ? last.line : lu.ttcLine;
  const labels = (list: Extra[]) => {
    const at = [...new Set(list.map((x) => x.line))];
    const named = at.slice(0, 4).map((l) => `« ${rows[l - 1]!.trim().replace(/\s+/g, " ").slice(0, 60)} »`);
    return named.concat(at.length > 4 ? pluriel(at.length - 4, "autre ligne", "autres lignes") : []).join(" et ");
  };
  return { htV, dueV, ttcV, ttcLine, other, labels };
}
export type Totaux = ReturnType<typeof totauxLus>;

/**
 * Lignes sans quantité ni prix (forfait, main d'œuvre) écrites avant le total et qui comblent l'écart. Il les faut toutes, et
 * aucune ne doit ressembler à un sous-total : sinon l'explication reste à vérifier (`sure` faux). Une ligne à moitié lue est
 * signalée, son calcul n'ayant pas pu être vérifié.
 */
function sansCalcul(lu: Lu, gap: D): { found: Extra[]; sure: boolean } | null {
  const { findings, rows } = lu;
  const bare = lu.bare.filter((x) => x.line < lu.htLine);
  if (!bare.length) return null;
  const all = bare.reduce((s, x) => s.plus(x.value), toDecimal(0));
  const every = close(all, gap);
  const found = every ? bare : explainGap(gap, bare);
  if (!found) return null;
  const used = new Set(found);
  for (const x of bare.filter((b) => b.half && used.has(b)))
    findings.push({
      kind: "ligne",
      status: "a_verifier",
      line: x.line,
      source: rows[x.line - 1]!.trim(),
      message: "Quantité ou prix non lu : le calcul de cette ligne n'a pas pu être vérifié",
    });
  return { found, sure: every && !bare.some((x) => x.running) };
}

/** Somme des lignes = total HT, frais et remises compris. */
export function verifierSomme(lu: Lu, { htV, ttcV, labels }: Totaux) {
  const { rows, findings, extras } = lu;
  if (lu.articles && htV) {
    const sum = lu.articleSum;
    const same = close(sum.abs(), htV.abs());
    const gap = htV.minus(sum);
    const known = same ? null : explainGap(gap, extras);
    const flat = same || known ? null : sansCalcul(lu, gap);
    const why = known ?? flat?.found ?? null;
    // Carte de restaurant, ticket : les prix des lignes sont déjà TTC.
    const taxed = !same && !why && ttcV && close(sum.abs(), ttcV.abs());
    // Une seule lecture possible d'un montant abîmé rend la somme juste : à relire, l'erreur n'est pas celle du fournisseur.
    const reread =
      same || why || taxed || !lu.misread.length
        ? null
        : (explainGap(gap, lu.misread) ??
          explainGap(gap, [...lu.misread, ...lu.bare.filter((x) => x.line < lu.htLine)]));
    if (reread) {
      findings.push({
        kind: "total_ht",
        status: "a_verifier",
        line: lu.htLine,
        source: rows[lu.htLine - 1]!.trim(),
        message: `La somme des lignes donne le total HT ${fr(htV)} seulement si le montant de ${labels(reread)} est mal lu`,
      });
      return;
    }
    findings.push(
      same || why || taxed
        ? {
            kind: "total_ht",
            status: flat && !flat.sure ? "a_verifier" : "ok",
            line: lu.htLine,
            source: rows[lu.htLine - 1]!.trim(),
            message: taxed
              ? "Somme des lignes = total TTC (prix écrits TTC)"
              : why
                ? flat && !flat.sure
                  ? `La somme des lignes ne donne le total HT ${fr(htV)} qu'en comptant ${labels(why)} : est-ce bien un article ?`
                  : `Somme des lignes et ${labels(why)} = total HT`
                : "Somme des lignes = total HT",
          }
        : {
            kind: "total_ht",
            status: "incoherent",
            line: lu.htLine,
            source: rows[lu.htLine - 1]!.trim(),
            message: `Somme des lignes ${fr(sum)} ≠ total HT ${fr(htV)} (écart ${fr(sum.minus(htV))})`,
          },
    );
  }
}

/** Plusieurs taux sans leur base : chaque TVA donne la sienne (montant ÷ taux), et réunies elles font le total HT. */
function verifierSansBase(lu: Lu, htV: D | null) {
  const { findings, vat, extras } = lu;
  if (!htV || vat.length < 2 || vat.some((v) => v.base || !v.rate.gt(0))) return;
  const zero = toDecimal(0);
  const bases = vat.reduce((s, v) => s.plus(v.amount.times(100).dividedBy(v.rate)), zero);
  // Une TVA est arrondie au centime : sa base n'est connue qu'à quelques centimes près.
  const slack = vat.reduce((s, v) => s.plus(toDecimal(1).dividedBy(v.rate)), toDecimal("0.02"));
  const gap = htV.minus(bases);
  // Consigne, frais ou article sans TVA : le total HT dépasse alors les bases, sans erreur.
  if (gap.abs().lte(slack) || (gap.gt(0) && extras.length)) return;
  findings.push({
    kind: "tva",
    status: "a_verifier",
    line: vat[0]!.line,
    source: vat[0]!.source,
    message: `Ces TVA correspondent à ${fr(bases)} HT, total HT lu ${fr(htV)} : un taux ou un montant est à vérifier`,
  });
}

/** TVA = base × taux pour chaque taux lu ; rend la TVA totale. */
export function verifierTva(lu: Lu, { htV, ttcV }: Totaux): D | null {
  const { findings, vat, vatAlone } = lu;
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
  verifierSansBase(lu, htV);
  const vatRead =
    lu.tvaTotal ?? (vat.length || !vatAlone.length ? null : vatAlone.reduce((s, v) => s.plus(v), toDecimal(0)));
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
  return vatSum;
}

/** HT + TVA = TTC ; rend les frais et remises qui expliquent l'écart. */
export function verifierTtc(lu: Lu, { htV, ttcV, ttcLine, labels }: Totaux, vatSum: D | null): Extra[] {
  const { rows, findings, extras } = lu;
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
  return inTtc;
}

/** Documents sans total HT, sans TVA, ou dont la TVA n'a pas été lue. */
export function verifierSansTva(lu: Lu, { htV, ttcV, ttcLine }: Totaux, vatSum: D | null, text: string) {
  const { rows, findings, vat } = lu;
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
}

/** Reste à payer : acompte retranché, consigne ajoutée. */
export function verifierNetAPayer(lu: Lu, { dueV, ttcV, labels }: Totaux, inTtc: Extra[]) {
  const { rows, findings, extras } = lu;
  // Reste à payer : acompte retranché, consigne ajoutée.
  if (lu.ttc && dueV) {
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
}

/** Sans total HT relié aux lignes : le total écrit doit être leur somme, avec ou sans la TVA. Sinon rien n'est dit juste. */
export function verifierTotalSeul(lu: Lu, { ttcV, ttcLine, other, labels }: Totaux, vatSum: D | null) {
  const { rows, findings, extras, bare } = lu;
  if (!lu.articles || findings.some((f) => f.kind === "total_ht")) return;
  const total = ttcV ? { value: ttcV, line: ttcLine } : other;
  if (!total) {
    if (!lu.lines.length || findings.some((f) => f.status !== "ok")) return;
    const message = "Aucun total lu : seul le calcul des lignes a pu être vérifié";
    findings.push({ kind: "ttc", status: "a_verifier", line: null, source: "", message });
    return;
  }
  const source = rows[total.line - 1]!.trim();
  const sums = [lu.articleSum, ...(vatSum ? [lu.articleSum.plus(vatSum)] : [])];
  const hit = sums.findIndex((s) => close(s.abs(), total.value.abs(), toDecimal("0.02")));
  const gaps = hit < 0 ? sums.map((s) => explainGap(total.value.minus(s), [...extras, ...bare])) : [];
  const why = gaps.find((g) => g) ?? null;
  const taxed = (hit < 0 ? gaps.findIndex((g) => g) : hit) === 1 ? " + TVA" : "";
  findings.push({
    kind: "ttc",
    status: hit >= 0 || why ? "ok" : "a_verifier",
    line: total.line,
    source,
    message:
      hit >= 0 || why
        ? `Somme des lignes${taxed}${why ? ` et ${labels(why)}` : ""} = total`
        : `Somme des lignes ${fr(lu.articleSum)}${vatSum ? `, TVA ${fr(vatSum)}` : ""} : le total ${fr(total.value)} n'est pas expliqué`,
  });
}

/** Ce qui n'a pas pu être vérifié est dit : un « ok » laisserait croire le contraire. */
export function signalerNonLu(lu: Lu, { htV, ttcV }: Totaux) {
  const { rows, findings } = lu;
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
}
