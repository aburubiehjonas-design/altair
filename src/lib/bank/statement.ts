/**
 * Lecture des relevés bancaires (lot 7, étape 1) : CSV des banques françaises et OFX.
 * Aucun accès direct à une banque : le porteur télécharge le relevé dans son espace bancaire et l'importe.
 *
 * CSV : séparateur « ; », « , » ou tabulation détecté ; en-têtes reconnus (insensibles à la casse et aux accents) :
 *   date        Date, Date opération, Date de comptabilisation, Date comptable
 *   date valeur Date valeur, Date de valeur
 *   libellé     Libellé, Libelle, Libellé opération, Description, Intitulé (plusieurs colonnes de libellé sont jointes)
 *   montant     Montant, Montant (EUR)  — ou deux colonnes Débit / Crédit
 *   solde       Solde (facultatif, contrôle)
 * Lignes d'en-tête de banque (numéro de compte, période…) avant le tableau ignorées.
 */
import { euroCents } from "@/lib/format/nombre-saisi";
import Papa from "papaparse";
import { createHash } from "node:crypto";
import { FinancialInputError, Money } from "@/lib/finance";

export type StatementRow = {
  line: number;
  bookingDate: string;
  valueDate: string | null;
  label: string;
  amount: string;
  balanceAfter: string | null;
  rowHash: string;
};
export type StatementIssue = { line: number; message: string };
export type ParsedStatement = {
  format: "csv" | "ofx";
  rows: StatementRow[];
  errors: StatementIssue[];
  fileSha256: string;
  periodFrom: string | null;
  periodTo: string | null;
};

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_STATEMENT_ROWS = 20_000;

export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const norm = (h: string) =>
  h
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Montant français ou anglais : « 1 234,56 », « -12.30 », « 12,30 € », « (12,30) ». */
export function parseAmount(raw: string): string {
  let s = euroCents(raw)
    .trim()
    .replace(/[\s  €]/g, "")
    .replace(/EUR$/i, "");
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.endsWith("-")) {
    neg = true;
    s = s.slice(0, -1);
  }
  if (s.includes(",") && s.includes("."))
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new FinancialInputError(`montant invalide « ${raw} »`);
  if (neg && !s.startsWith("-")) s = `-${s}`;
  return Money.of(s).toStorage();
}

/** Date JJ/MM/AAAA, JJ/MM/AA, JJ-MM-AAAA, JJ.MM.AAAA, AAAA-MM-JJ ou AAAAMMJJ (OFX). */
export function parseBankDate(raw: string): string {
  const s = raw.trim();
  let y: number, m: number, d: number, r: RegExpExecArray | null;
  if ((r = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) [y, m, d] = [+r[1]!, +r[2]!, +r[3]!];
  else if ((r = /^(\d{4})(\d{2})(\d{2})/.exec(s))) [y, m, d] = [+r[1]!, +r[2]!, +r[3]!];
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s))) {
    d = +r[1]!;
    m = +r[2]!;
    y = +r[3]!;
    if (y < 100) y += 2000;
  } else throw new FinancialInputError(`date invalide « ${raw} »`);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d)
    throw new FinancialInputError(`date inexistante « ${raw} »`);
  return dt.toISOString().slice(0, 10);
}

/** Empreinte d'une ligne : deux lignes identiques dans le même fichier sont distinguées par leur rang, un réimport ne crée pas de doublon. */
function withHashes(rows: Omit<StatementRow, "rowHash">[], idOf?: (i: number) => string | null): StatementRow[] {
  const seen = new Map<string, number>();
  return rows.map((r, i) => {
    const fit = idOf?.(i);
    if (fit) return { ...r, rowHash: sha256(`fitid|${fit}`) };
    const key = `${r.bookingDate}|${r.amount}|${r.label.toLowerCase().replace(/\s+/g, " ")}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, rowHash: sha256(`${key}|${n}`) };
  });
}

const ROLE: Record<string, "date" | "valeur" | "libelle" | "montant" | "debit" | "credit" | "solde"> = {
  date: "date",
  "date operation": "date",
  "date de l operation": "date",
  "date comptable": "date",
  "date de comptabilisation": "date",
  "date d operation": "date",
  "booking date": "date",
  "date valeur": "valeur",
  "date de valeur": "valeur",
  "value date": "valeur",
  libelle: "libelle",
  "libelle operation": "libelle",
  "libelle de l operation": "libelle",
  "libelle simplifie": "libelle",
  "libelle complementaire": "libelle",
  description: "libelle",
  intitule: "libelle",
  detail: "libelle",
  "informations complementaires": "libelle",
  reference: "libelle",
  label: "libelle",
  montant: "montant",
  "montant eur": "montant",
  "montant en euros": "montant",
  "montant euros": "montant",
  amount: "montant",
  debit: "debit",
  "debit eur": "debit",
  "debit euros": "debit",
  credit: "credit",
  "credit eur": "credit",
  "credit euros": "credit",
  solde: "solde",
  "solde eur": "solde",
  balance: "solde",
};

export function parseCsvStatement(content: string): ParsedStatement {
  const errors: StatementIssue[] = [];
  const text = content.replace(/^﻿/, "");
  const res = Papa.parse<string[]>(text, { delimiter: "", skipEmptyLines: "greedy" });
  const table = res.data;
  // Ligne d'en-tête : la première qui contient une date et un montant (ou débit/crédit).
  let head = -1;
  let roles: (string | undefined)[] = [];
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const r = table[i]!.map((c) => ROLE[norm(c)]);
    if (
      r.includes("date") &&
      (r.includes("montant") || r.includes("debit") || r.includes("credit")) &&
      r.includes("libelle")
    ) {
      head = i;
      roles = r;
      break;
    }
  }
  if (head < 0)
    return {
      format: "csv",
      rows: [],
      errors: [
        {
          line: 1,
          message:
            "En-têtes non reconnus : il faut au moins une colonne Date, une colonne Libellé et une colonne Montant (ou Débit et Crédit).",
        },
      ],
      fileSha256: sha256(content),
      periodFrom: null,
      periodTo: null,
    };
  const idx = (role: string) => roles.findIndex((r) => r === role);
  const labelCols = roles.map((r, i) => (r === "libelle" ? i : -1)).filter((i) => i >= 0);
  const out: Omit<StatementRow, "rowHash">[] = [];
  for (let i = head + 1; i < table.length; i++) {
    const cells = table[i]!;
    const line = i + 1;
    const cell = (j: number) => (j >= 0 ? (cells[j] ?? "").trim() : "");
    if (!cell(idx("date"))) continue; // lignes de total ou de pied de relevé
    try {
      const bookingDate = parseBankDate(cell(idx("date")));
      const valueDate = cell(idx("valeur")) ? parseBankDate(cell(idx("valeur"))) : null;
      let amount: string;
      if (idx("montant") >= 0 && cell(idx("montant"))) amount = parseAmount(cell(idx("montant")));
      else {
        const deb = cell(idx("debit")),
          cre = cell(idx("credit"));
        if (!deb && !cre) throw new FinancialInputError("ni débit ni crédit");
        const d = deb ? Money.of(parseAmount(deb)).round() : Money.zero();
        const c = cre ? Money.of(parseAmount(cre)).round() : Money.zero();
        // Débit souvent écrit en positif : une sortie reste négative.
        amount = c.sub(d.isNegative() ? d.negate() : d).toStorage();
      }
      if (Money.of(amount).isZero()) continue;
      const label =
        labelCols.map(cell).filter(Boolean).join(" · ").replace(/\s+/g, " ").slice(0, 300) || "(sans libellé)";
      const balanceAfter = cell(idx("solde")) ? parseAmount(cell(idx("solde"))) : null;
      out.push({ line, bookingDate, valueDate, label, amount, balanceAfter });
    } catch (e) {
      errors.push({ line, message: (e as Error).message });
    }
    if (out.length > MAX_STATEMENT_ROWS) {
      errors.push({ line, message: `Plus de ${MAX_STATEMENT_ROWS} lignes : découpez le relevé.` });
      break;
    }
  }
  const dates = out.map((r) => r.bookingDate).sort();
  return {
    format: "csv",
    rows: withHashes(out),
    errors,
    fileSha256: sha256(content),
    periodFrom: dates[0] ?? null,
    periodTo: dates.at(-1) ?? null,
  };
}

/** OFX 1.x (SGML) ou 2.x (XML) : blocs STMTTRN (DTPOSTED, TRNAMT, NAME, MEMO, FITID). */
export function parseOfxStatement(content: string): ParsedStatement {
  const errors: StatementIssue[] = [];
  const blocks = content
    .split(/<STMTTRN>/i)
    .slice(1)
    .map((b) => b.split(/<\/STMTTRN>/i)[0]!);
  const tag = (b: string, t: string) => new RegExp(`<${t}>([^<\\r\\n]*)`, "i").exec(b)?.[1]?.trim() ?? "";
  const ids: (string | null)[] = [];
  const out: Omit<StatementRow, "rowHash">[] = [];
  blocks.forEach((b, i) => {
    try {
      const amount = parseAmount(tag(b, "TRNAMT"));
      if (Money.of(amount).isZero()) return;
      const label =
        [tag(b, "NAME"), tag(b, "MEMO")]
          .filter(Boolean)
          .filter((v, k, a) => a.indexOf(v) === k)
          .join(" · ")
          .replace(/&amp;/g, "&")
          .slice(0, 300) || "(sans libellé)";
      out.push({
        line: i + 1,
        bookingDate: parseBankDate(tag(b, "DTPOSTED")),
        valueDate: tag(b, "DTAVAIL") ? parseBankDate(tag(b, "DTAVAIL")) : null,
        label,
        amount,
        balanceAfter: null,
      });
      ids.push(tag(b, "FITID") || null);
    } catch (e) {
      errors.push({ line: i + 1, message: `opération ${i + 1} : ${(e as Error).message}` });
    }
  });
  if (!blocks.length) errors.push({ line: 1, message: "Aucune opération trouvée dans le fichier OFX." });
  const dates = out.map((r) => r.bookingDate).sort();
  return {
    format: "ofx",
    rows: withHashes(out, (i) => ids[i] ?? null),
    errors,
    fileSha256: sha256(content),
    periodFrom: dates[0] ?? null,
    periodTo: dates.at(-1) ?? null,
  };
}

export function parseStatement(fileName: string, content: string): ParsedStatement {
  return /\.(ofx|qfx)$/i.test(fileName) || /<OFX>/i.test(content.slice(0, 2000))
    ? parseOfxStatement(content)
    : parseCsvStatement(content);
}
