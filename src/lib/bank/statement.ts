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
 *   sens        Sens (Débit/Crédit, D/C, +/-) : signe d'un montant écrit sans signe
 *   devise      Devise : une ligne dans une autre monnaie que l'euro est refusée, jamais comptée comme des euros
 * Lignes d'en-tête de banque (numéro de compte, période…) avant le tableau ignorées.
 */
import { montantsDuFichier } from "@/lib/format/milliers";
import { euroCents } from "@/lib/format/nombre-saisi";
import Papa from "papaparse";
import { guillemetOuvert } from "@/lib/imports/csv-records";
import { createHash } from "node:crypto";
import { FinancialInputError, Money } from "@/lib/finance";
import { valeurDe } from "@/lib/format/dictionnaire";

export type StatementRow = {
  line: number;
  bookingDate: string;
  valueDate: string | null;
  label: string;
  amount: string;
  balanceAfter: string | null;
  rowHash: string;
  /** Empreinte de secours quand la banque donne deux fois le même identifiant à des opérations différentes (OFX). */
  altHash?: string;
};
export type StatementIssue = { line: number; message: string };
export type ParsedStatement = {
  format: "csv" | "ofx";
  rows: StatementRow[];
  errors: StatementIssue[];
  fileSha256: string;
  periodFrom: string | null;
  periodTo: string | null;
  /** Solde écrit par la banque dans un fichier OFX, à cette date (fin de journée) ; absent d'un CSV. */
  closing?: { date: string; balance: string } | null;
};

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_STATEMENT_ROWS = 20_000;
/** Erreurs listées au plus : les premières suffisent à corriger le fichier, refusé de toute façon. */
const MAX_ERRORS = 200;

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
    .replace(/[−–]/g, "-")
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

/** Date JJ/MM/AAAA, JJ/MM/AA, JJ-MM-AAAA, JJ.MM.AAAA (heure ignorée), AAAA-MM-JJ, AAAA/MM/JJ ou AAAAMMJJ (OFX). */
export function parseBankDate(raw: string): string {
  const s = raw.trim();
  let y: number, m: number, d: number, r: RegExpExecArray | null;
  if ((r = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(s))) [y, m, d] = [+r[1]!, +r[2]!, +r[3]!];
  else if ((r = /^(\d{4})(\d{2})(\d{2})/.exec(s))) [y, m, d] = [+r[1]!, +r[2]!, +r[3]!];
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:\s+\d{1,2}[:h]\d{2}(?::\d{2})?)?$/i.exec(s))) {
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

/**
 * Empreinte d'une ligne : deux lignes identiques dans le même fichier sont distinguées par leur rang, un réimport ne crée
 * pas de doublon. OFX : l'identifiant de la banque fait foi ; s'il est donné à deux opérations différentes, la seconde
 * garde sa propre empreinte (C19-061 : elle passait pour un doublon et disparaissait).
 */
function withHashes(rows: Omit<StatementRow, "rowHash">[], idOf?: (i: number) => string | null): StatementRow[] {
  const seen = new Map<string, number>();
  const byId = new Map<string, string>();
  return rows.map((r, i) => {
    const key = `${r.bookingDate}|${r.amount}|${r.label.toLowerCase().replace(/\s+/g, " ")}`;
    const fit = idOf?.(i);
    if (fit) {
      const altHash = sha256(`fitid|${fit}|${key}`);
      const first = byId.get(fit);
      if (first === undefined) byId.set(fit, key);
      return { ...r, rowHash: first === undefined || first === key ? sha256(`fitid|${fit}`) : altHash, altHash };
    }
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, rowHash: sha256(`${key}|${n}`) };
  });
}

const ROLE: Record<
  string,
  "date" | "valeur" | "libelle" | "montant" | "debit" | "credit" | "solde" | "sens" | "devise"
> = {
  date: "date",
  "date operation": "date",
  "date de l operation": "date",
  "date comptable": "date",
  "date de comptabilisation": "date",
  "date d operation": "date",
  "booking date": "date",
  dateop: "date",
  "date valeur": "valeur",
  "date de valeur": "valeur",
  "value date": "valeur",
  dateval: "valeur",
  libelle: "libelle",
  "libelle operation": "libelle",
  "libelle de l operation": "libelle",
  "libelle simplifie": "libelle",
  "libelle complementaire": "libelle",
  "detail de l ecriture": "libelle",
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
  "montant en euro": "montant",
  "montant operation en euro": "montant",
  "montant operation en euros": "montant",
  "montant operation": "montant",
  "montant de l operation": "montant",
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
  sens: "sens",
  "sens operation": "sens",
  "sens de l operation": "sens",
  devise: "devise",
  monnaie: "devise",
  currency: "devise",
};

/**
 * « ANCIEN SOLDE », « SOLDE CRÉDITEUR AU 30/11/2026 » : un solde écrit au milieu des opérations n'est pas une opération, il
 * comptait comme un encaissement (C19-316). Le libellé entier doit le dire : « SOLDE DE TOUT COMPTE » reste un paiement.
 */
const BALANCE_LINE =
  /^(?:(?:ancien|nouveau) solde(?: crediteur| debiteur)?|solde (?:crediteur|debiteur|precedent|initial|final|d ouverture|de cloture))(?: (?:au|du|en|le))?[ \d]*$|^solde (?:au|du|le) \d[ \d]*$/;
export const isBalanceLine = (label: string) => BALANCE_LINE.test(norm(label));

const EURO = /^(eur|euros?|€)$/i;
const notEuro = (currency: string) =>
  new FinancialInputError(`opération en ${currency} : ALTAIR ne lit que les comptes en euros`);

/** Montant sans signe et colonne « Sens » : un débit devient une sortie (C19-061 : il comptait comme une entrée). */
function withDirection(amount: string, direction: string): string {
  if (!direction) return amount;
  const d = norm(direction);
  const m = Money.of(amount);
  if (d === "d" || d.startsWith("debit") || direction.trim() === "-")
    return (m.isNegative() ? m : m.negate()).toStorage();
  if (d === "c" || d.startsWith("credit") || direction.trim() === "+") return amount;
  throw new FinancialInputError(`sens « ${direction} » inconnu (débit ou crédit attendu)`);
}

/** Ligne d'en-tête : la première qui contient une date, un libellé et un montant (ou débit/crédit). */
function findHeader(rows: string[][]): { head: number; roles: (string | undefined)[] } | null {
  for (const [head, cells] of rows.entries()) {
    const roles = cells.map((c) => valeurDe(ROLE, norm(c)));
    if (
      roles.includes("date") &&
      (roles.includes("montant") || roles.includes("debit") || roles.includes("credit")) &&
      roles.includes("libelle")
    )
      return { head, roles };
  }
  return null;
}

export function parseCsvStatement(content: string): ParsedStatement {
  const errors: StatementIssue[] = [];
  const text = content.replace(/^﻿/, "");
  // Séparateur deviné sans les lignes vides, puis lecture avec elles : les numéros de ligne affichés sont ceux du fichier.
  const guess = Papa.parse<string[]>(text, { delimiter: "", skipEmptyLines: "greedy", preview: 60 }).meta.delimiter;
  // La virgule des centimes trompe parfois la devinette, et le relevé était refusé (C19-318) : le bon séparateur est celui
  // qui fait apparaître la ligne d'en-tête.
  let delimiter = guess;
  let header: ReturnType<typeof findHeader> = null;
  for (const d of new Set([guess, ";", "\t", ",", "|"])) {
    header = findHeader(Papa.parse<string[]>(text, { delimiter: d, preview: 60 }).data);
    if (header) {
      delimiter = d;
      break;
    }
  }
  const { head, roles } = header ?? { head: -1, roles: [] };
  // Lignes vides comprises : au-delà, le relevé est refusé plus bas sans avoir lu tout le fichier.
  const lu = header ? Papa.parse<string[]>(text, { delimiter, preview: 3 * MAX_STATEMENT_ROWS }) : null;
  const table = lu?.data ?? [];
  const ouvert = guillemetOuvert(lu?.errors ?? []);
  // Relevé refusé en entier : les opérations avalées par le guillemet auraient manqué en banque.
  if (ouvert)
    return { format: "csv", rows: [], errors: [ouvert], fileSha256: sha256(content), periodFrom: null, periodTo: null };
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
  const places = new Map<string | undefined, number>();
  roles.forEach((r, i) => {
    if (!places.has(r)) places.set(r, i);
  });
  const idx = (role: string) => places.get(role) ?? -1;
  const labelCols = roles.map((r, i) => (r === "libelle" ? i : -1)).filter((i) => i >= 0);
  // « 1.250 » : mille deux cent cinquante, ou 1,25 ? Les autres montants du relevé tranchent (C19-242).
  const argent = ["montant", "debit", "credit", "solde"].map(idx).filter((j) => j >= 0);
  const lisible = montantsDuFichier(table.slice(head + 1).flatMap((r) => argent.map((j) => r[j] ?? "")));
  const montant = (raw: string) => parseAmount(lisible(raw));
  const out: Omit<StatementRow, "rowHash">[] = [];
  for (let i = head + 1; i < table.length; i++) {
    const cells = table[i]!;
    const line = i + 1;
    const cell = (j: number) => (j >= 0 ? (cells[j] ?? "").trim() : "");
    const day = cell(idx("date"));
    // Lignes de total ou de pied de relevé ; « Solde final » écrit sous la date faisait refuser tout le relevé (C12-406).
    if (!day || isBalanceLine(day) || /^(sous )?totaux?$|^(sous )?total( |$)/.test(norm(day))) continue;
    try {
      const currency = cell(idx("devise"));
      if (currency && !EURO.test(currency)) throw notEuro(currency);
      const bookingDate = parseBankDate(day);
      const valueDate = cell(idx("valeur")) ? parseBankDate(cell(idx("valeur"))) : null;
      let amount: string;
      if (idx("montant") >= 0 && cell(idx("montant")))
        amount = withDirection(montant(cell(idx("montant"))), cell(idx("sens")));
      else {
        const deb = cell(idx("debit")),
          cre = cell(idx("credit"));
        if (!deb && !cre) throw new FinancialInputError("ni débit ni crédit");
        const d = deb ? Money.of(montant(deb)).round() : Money.zero();
        const c = cre ? Money.of(montant(cre)).round() : Money.zero();
        // Débit souvent écrit en positif : une sortie reste négative.
        amount = c.sub(d.isNegative() ? d.negate() : d).toStorage();
      }
      if (Money.of(amount).isZero()) continue;
      const label =
        labelCols.map(cell).filter(Boolean).join(" · ").replace(/\s+/g, " ").slice(0, 300) || "(sans libellé)";
      if (isBalanceLine(label)) continue;
      const balanceAfter = cell(idx("solde")) ? montant(cell(idx("solde"))) : null;
      out.push({ line, bookingDate, valueDate, label, amount, balanceAfter });
    } catch (e) {
      errors.push({ line, message: (e as Error).message });
      if (errors.length >= MAX_ERRORS) break;
    }
    if (out.length > MAX_STATEMENT_ROWS) {
      errors.push({ line, message: `Plus de ${MAX_STATEMENT_ROWS} lignes : découpez le relevé.` });
      break;
    }
  }
  if (table.length === 3 * MAX_STATEMENT_ROWS && !errors.length)
    errors.push({ line: table.length, message: `Plus de ${MAX_STATEMENT_ROWS} lignes : découpez le relevé.` });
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

/** Caractères spéciaux d'un libellé OFX (« L&apos;Oréal », « Caf&#233; »). */
const decodeEntities = (s: string) =>
  s
    .replace(/&#(\d{2,5});/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Fichier de plusieurs comptes, ou d'un compte dans une autre monnaie : refusé en entier, avec le conseil à suivre. */
function ofxRefusal(content: string): string | null {
  const accounts = new Set<string>();
  for (const part of content.split(/<(?:CC)?STMTRS>/i).slice(1)) {
    if (!/<STMTTRN>/i.test(part)) continue;
    const currency = /<CURDEF>([^<\r\n]*)/i.exec(part)?.[1]?.trim();
    if (currency && !EURO.test(currency)) return `Compte en ${currency} : ALTAIR ne lit que les comptes en euros.`;
    // Numéro du compte lui-même, avant la liste (un virement cite aussi le compte du destinataire).
    const id = /<ACCTID>([^<\r\n]*)/i.exec(part.split(/<BANKTRANLIST>/i)[0]!)?.[1]?.trim();
    if (id) accounts.add(id);
  }
  return accounts.size > 1
    ? `Ce fichier mélange ${accounts.size} comptes (${[...accounts].map((a) => `…${a.slice(-4)}`).join(", ")}) : dans votre banque en ligne, exportez un seul compte à la fois.`
    : null;
}

/**
 * Solde donné par la banque (LEDGERBAL), pour vérifier qu'il ne manque pas d'opération (C19-325). Souvent celui du jour du
 * téléchargement : daté après la fin de la période du fichier, il compte des opérations absentes et ne sert pas.
 */
function ofxClosing(content: string, last: string | undefined): ParsedStatement["closing"] {
  const block = /<LEDGERBAL>([\s\S]{0,400})/i.exec(content)?.[1];
  const read = (from: string | undefined, t: string) =>
    new RegExp(`<${t}>([^<\\r\\n]*)`, "i").exec(from ?? "")?.[1]?.trim();
  const amount = read(block, "BALAMT"),
    asOf = read(block, "DTASOF"),
    end = read(content, "DTEND");
  if (!last || !amount || !asOf) return null;
  try {
    const date = parseBankDate(asOf);
    const until = end ? parseBankDate(end) : last;
    return date < last || date > (until > last ? until : last) ? null : { date, balance: parseAmount(amount) };
  } catch {
    return null; // Solde ou date illisible : pas de contrôle, le relevé reste lisible.
  }
}

/** OFX 1.x (SGML) ou 2.x (XML) : blocs STMTTRN (DTPOSTED, TRNAMT, NAME, MEMO, FITID). */
export function parseOfxStatement(content: string): ParsedStatement {
  const errors: StatementIssue[] = [];
  const refusal = ofxRefusal(content);
  if (refusal)
    return {
      format: "ofx",
      rows: [],
      errors: [{ line: 1, message: refusal }],
      fileSha256: sha256(content),
      periodFrom: null,
      periodTo: null,
    };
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
      const id = tag(b, "FITID") || null;
      const raw = [tag(b, "NAME"), tag(b, "MEMO")]
        .filter(Boolean)
        .filter((v, k, a) => a.indexOf(v) === k)
        .join(" · ");
      // Sans identifiant, le libellé fait partie de l'empreinte : il reste lu comme avant, pour ne rien compter deux fois.
      const label = (id ? decodeEntities(raw) : raw.replace(/&amp;/g, "&")).slice(0, 300) || "(sans libellé)";
      out.push({
        line: i + 1,
        bookingDate: parseBankDate(tag(b, "DTPOSTED")),
        valueDate: tag(b, "DTAVAIL") ? parseBankDate(tag(b, "DTAVAIL")) : null,
        label,
        amount,
        balanceAfter: null,
      });
      ids.push(id);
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
    closing: ofxClosing(content, dates.at(-1)),
  };
}

export function parseStatement(fileName: string, content: string): ParsedStatement {
  return /\.(ofx|qfx)$/i.test(fileName) || /<OFX>/i.test(content.slice(0, 2000))
    ? parseOfxStatement(content)
    : parseCsvStatement(content);
}
