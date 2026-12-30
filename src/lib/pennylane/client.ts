/**
 * Client Pennylane en lecture seule (lot 7, étape 2) : uniquement des requêtes GET, jamais d'écriture.
 *
 * Documentation lue le 28/11/2026 (pennylane.readme.io) :
 * - jeton d'entreprise créé dans Pennylane › Paramètres › Connectivité › Développeurs, droits « Lecture seule » (API V2) ;
 * - en-tête `Authorization: Bearer <jeton>`, base https://app.pennylane.com/api/external/v2 ;
 * - GET /me (accessible à tout jeton valide) ; listes paginées par curseur : `limit`, `cursor` → `items`, `has_more`, `next_cursor` ;
 * - limite : 25 requêtes toutes les 5 secondes par jeton (429 + en-tête retry-after).
 * Les chemins /supplier_invoices, /customer_invoices et /transactions et les noms de champs des pièces ne sont pas
 * confirmés par un appel réel : la lecture des champs est tolérante et la pièce brute est conservée.
 * Relu le 30/11/2026 (pages .md de la référence : getbankaccounts, gettransactions, getsupplierinvoices, getcustomerinvoices) :
 * - GET /bank_accounts (scope bank_accounts:readonly) : id, name, currency, balance (chaîne décimale) ;
 * - transaction : id, date, label, amount (euros), bank_account { id }, customer / supplier { id }, categories [{ label }] ;
 * - factures : amount (TTC en euros), currency_amount_before_tax (HT), remaining_amount_with_tax, deadline, paid ;
 *   statut fournisseur `payment_status`, statut client `status` (upcoming, late, paid…). Le champ `tax` est décrit de façon
 *   ambiguë (« taxable amount ») : la TVA est calculée TTC − HT, `tax` seulement à défaut.
 *
 * ALTAIR_PENNYLANE_TRANSPORT=mock (tests, e2e, poste de développement) : aucune requête réseau, réponses fictives.
 */
import { appelExterne } from "@/lib/http/appel-externe";
import { INJOIGNABLE } from "@/lib/integrations/health";
import { D } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance";
import { parseAmount, parseBankDate } from "@/lib/bank/statement";
import { embeddedCategories, isCreditNote, type PennylaneCategoryLink } from "./categories";
import { DomainError, type DomainErrorCode } from "@/lib/errors";
import { fetcherFictif } from "./transport-fictif";

export const PENNYLANE_BASE = process.env.PENNYLANE_API_BASE || "https://app.pennylane.com/api/external/v2";
export const PENNYLANE_KINDS = [
  {
    kind: "supplier_invoice",
    path: "/supplier_invoices",
    label: "Factures fournisseurs",
    scope: "supplier_invoices:readonly",
  },
  {
    kind: "customer_invoice",
    path: "/customer_invoices",
    label: "Factures clients",
    scope: "customer_invoices:readonly",
  },
  { kind: "transaction", path: "/transactions", label: "Transactions bancaires", scope: "transactions:readonly" },
  {
    kind: "bank_account",
    path: "/bank_accounts",
    label: "Comptes bancaires et soldes",
    scope: "bank_accounts:readonly",
  },
] as const;
export type PennylaneKind = (typeof PENNYLANE_KINDS)[number]["kind"];
export const MAX_PAGES = 50;
export const PAGE_SIZE = 100;

export class PennylaneError extends DomainError {
  constructor(
    message: string,
    readonly status: number | null = null,
    code: DomainErrorCode = "refus",
  ) {
    super(message, { code });
  }
}

export type Fetcher = (
  url: string,
  init: { headers: Record<string, string>; method?: "GET" | "PUT" | "POST" | "DELETE"; body?: string | FormData },
) => Promise<{ status: number; headers: { get(n: string): string | null }; text(): Promise<string> }>;

/** Seule une nouvelle clé répare : inutile d'attendre d'autres essais. */
export const CLE_REFUSEE = "Clé refusée par Pennylane (invalide, expirée ou supprimée). Créez-en une nouvelle.";
export function explainStatus(status: number): string {
  if (status === 401) return CLE_REFUSEE;
  if (status === 403)
    return "Droit manquant sur cette clé : cochez la lecture de cette donnée en créant la clé dans Pennylane.";
  if (status === 404) return "Adresse introuvable chez Pennylane (API modifiée ?).";
  if (status === 429) return "Trop de requêtes : Pennylane demande de patienter. Réessayez dans une minute.";
  if (status >= 500) return "Pennylane ne répond pas correctement pour le moment. Réessayez plus tard.";
  return `Réponse inattendue de Pennylane (code ${status}).`;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MUET = "Pennylane ne répond pas : réessayez dans quelques minutes.";
const EFFET_INCONNU = "Pennylane ne répond pas. Vérifiez dans Pennylane avant de recommencer.";

/** GET JSON avec le jeton ; un seul nouvel essai après un 429 (attente retry-after, 10 s au plus). */
export async function pennylaneGet(
  token: string,
  path: string,
  params: Record<string, string> = {},
  fetcher: Fetcher = defaultFetcher(),
): Promise<unknown> {
  const url = `${PENNYLANE_BASE}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ""}`;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetcher(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    } catch {
      throw new PennylaneError(MUET, INJOIGNABLE);
    }
    if (res.status === 429 && attempt === 0) {
      await wait(Math.min(10, Number(res.headers.get("retry-after")) || 5) * 1000);
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new PennylaneError(explainStatus(res.status), res.status);
    // Réponse coupée en route (C12-109) : une panne passagère, pas une réponse illisible qui ferait douter de la connexion.
    const texte = await res.text().catch(() => {
      throw new PennylaneError(MUET, INJOIGNABLE);
    });
    try {
      return JSON.parse(texte);
    } catch {
      throw new PennylaneError("Réponse illisible de Pennylane.");
    }
  }
}

/**
 * Écriture dans Pennylane (Finance lot 6, v0.457) : PUT JSON, une seule tentative (jamais rejouée toute seule).
 * Appelée uniquement après un clic d'une personne dans ALTAIR. 403 = jeton en lecture seule.
 */
export async function pennylanePut(
  token: string,
  path: string,
  body: Record<string, unknown>,
  fetcher: Fetcher = defaultFetcher(),
): Promise<void> {
  await pennylaneWrite(token, "PUT", path, body, fetcher);
}

/**
 * Écriture dans Pennylane (PUT ou POST JSON, ou envoi d'un fichier) : une seule tentative, jamais rejouée toute seule,
 * appelée uniquement après un clic d'une personne dans ALTAIR (v0.540). Rend le JSON de la réponse (null si vide).
 */
export async function pennylaneWrite(
  token: string,
  method: "PUT" | "POST" | "DELETE",
  path: string,
  body: Record<string, unknown> | unknown[] | FormData | null,
  fetcher: Fetcher = defaultFetcher(),
): Promise<Record<string, unknown> | null> {
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  let res;
  try {
    res = await fetcher(`${PENNYLANE_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(isForm || body === null ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === null ? {} : { body: isForm ? (body as FormData) : JSON.stringify(body) }),
    });
  } catch {
    throw new PennylaneError(EFFET_INCONNU);
  }
  if (res.status === 403)
    throw new PennylaneError(
      "Cette clé Pennylane est en lecture seule pour ce geste. Recréez la clé dans Pennylane avec les cases de la page Finance › Pennylane d'ALTAIR, puis collez-la dans ALTAIR.",
      403,
    );
  if (res.status === 422 || res.status === 400)
    throw new PennylaneError(
      "Pennylane refuse ce changement pour cette facture (déjà payée, archivée, déjà traitée ou donnée refusée).",
      422,
    );
  if (res.status < 200 || res.status >= 300) throw new PennylaneError(explainStatus(res.status), res.status);
  // Accepté, puis coupé en route : l'effet est inconnu, la personne vérifie avant de recommencer.
  const t = await res.text().catch(() => {
    throw new PennylaneError(EFFET_INCONNU);
  });
  if (!t.trim()) return null;
  try {
    const j = JSON.parse(t);
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Envoie un fichier (PDF) dans Pennylane (POST /file_attachments, multipart) ; rend son identifiant. */
export async function pennylaneUpload(
  token: string,
  bytes: Uint8Array,
  filename: string,
  fetcher: Fetcher = defaultFetcher(),
  type = "application/pdf",
): Promise<number> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type }), filename);
  form.append("filename", filename.slice(0, 255));
  const j = await pennylaneWrite(token, "POST", "/file_attachments", form, fetcher);
  const id = Number(j?.id);
  if (!Number.isInteger(id) || id <= 0) throw new PennylaneError("Pennylane n'a pas rendu l'identifiant du fichier.");
  return id;
}

/**
 * Filtre Pennylane « date ≥ jour » (format documenté : tableau JSON de { field, operator, value } passé en chaîne),
 * accepté par /supplier_invoices et /transactions (lu le 15/12/2026). Audit Finance F-18.
 */
export const sinceFilter = (day: string) => ({
  filter: JSON.stringify([{ field: "date", operator: "gteq", value: day }]),
});
/** Listes qui acceptent le filtre de date (les autres sont toujours lues en entier, elles sont courtes). */
export const DATE_FILTERED_KINDS: readonly PennylaneKind[] = ["supplier_invoice", "transaction"];

/** Toutes les pages d'une liste (curseur), dans la limite de MAX_PAGES. */
export async function pennylaneList(
  token: string,
  path: string,
  fetcher?: Fetcher,
  params: Record<string, string> = {},
): Promise<{ items: Record<string, unknown>[]; truncated: boolean }> {
  const items: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = (await pennylaneGet(
      token,
      path,
      { ...params, limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) },
      fetcher,
    )) as { items?: unknown; has_more?: unknown; next_cursor?: unknown };
    if (!Array.isArray(body?.items)) throw new PennylaneError("Format de liste inattendu (champ « items » absent).");
    items.push(...(body.items.filter((x) => x && typeof x === "object") as Record<string, unknown>[]));
    cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
    if (!body.has_more || !cursor) return { items, truncated: false };
  }
  return { items, truncated: true };
}

export interface PennylaneMe {
  companyId: string | null;
  companyName: string | null;
  userName: string | null;
  /** SIREN ou SIRET de la société. */
  regNo: string | null;
  /** Droits de la clé ; vide si Pennylane ne les dit pas. */
  scopes: string[];
}

export function parseMe(body: unknown): PennylaneMe {
  const b = (body ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const company = b.company ?? {};
  const user = b.user ?? {};
  const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : null);
  const name = [str(user.first_name), str(user.last_name)].filter(Boolean).join(" ");
  return {
    companyId: str(company.id),
    companyName: str(company.name),
    userName: name || null,
    regNo: str(company.reg_no),
    scopes: Array.isArray(b.scopes) ? b.scopes.filter((x) => typeof x === "string") : [],
  };
}

/* ───────── Lecture tolérante d'une pièce ───────── */

const pick = (o: Record<string, unknown>, keys: string[]): unknown => {
  for (const k of keys) {
    const v = k
      .split(".")
      .reduce<unknown>(
        (acc, p) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[p] : undefined),
        o,
      );
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
};
const text = (v: unknown, max = 300) =>
  typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) || null : null;
/** Montant JSON (chaîne décimale, ou nombre converti tel qu'écrit) → chaîne décimale ; null si illisible. */
function amount(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  try {
    return parseAmount(String(v));
  } catch {
    return null;
  }
}
function day(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    return parseBankDate(v.slice(0, 10));
  } catch {
    return null;
  }
}

/**
 * États de paiement Pennylane qui veulent dire « réglée » (vraies données 19/12/2026, comparées par Jonas à l'écran
 * Pennylane) : « payée hors Pennylane » (paid_offline) et « paiement trouvé » (payment_found) sont rangées dans
 * l'onglet « Payées » de Pennylane, même quand `paid` vaut false et que le reste à payer n'est pas remis à zéro.
 * Avant la v0.634.10, ALTAIR les comptait à payer (517 655 € au lieu de 67 468 €).
 */
export const PAID_PAYMENT_STATUSES: ReadonlySet<string> = new Set([
  "paid",
  "fully_paid",
  "paid_offline",
  "payment_found",
]);
/**
 * Facture fournisseur « à traiter » (to_be_processed) : Pennylane ne la compte pas dans « À payer » (vraies données
 * 19/12/2026 : 209 factures à payer dans Pennylane, toutes « to_be_paid »). Elle reste une dette possible (TVA, charges),
 * mais n'entre ni dans « À payer » ni dans la prévision de trésorerie : elle est signalée à part.
 */
export const UNPROCESSED_PAYMENT_STATUS = "to_be_processed";
/** Pièce Pennylane brute « à traiter » (statut de paiement pas encore décidé dans Pennylane). */
export function awaitsProcessing(raw: unknown): boolean {
  return (
    !!raw && typeof raw === "object" && (raw as Record<string, unknown>).payment_status === UNPROCESSED_PAYMENT_STATUS
  );
}
/**
 * Opération bancaire à justifier comme dans Pennylane : justificatif exigé (`attachment_required`) ET montant pas
 * encore couvert par une facture (`outstanding_balance` différent de zéro). Vraies données 19/12/2026 : avec
 * `attachment_required` seul, ALTAIR affichait 3 440 opérations à justifier, Pennylane environ 80.
 * Sans `outstanding_balance` dans la pièce, `attachment_required` seul décide.
 */
export function transactionToJustify(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const o = raw as Record<string, unknown>;
  if (o.attachment_required !== true) return false;
  const left = amount(o.outstanding_balance);
  return left === null || !Money.of(left).isZero();
}

export interface PennylaneRecord {
  kind: PennylaneKind;
  externalId: string;
  number: string | null;
  label: string | null;
  thirdParty: string | null;
  date: string | null;
  dueDate: string | null;
  amount: string | null;
  remaining: string | null;
  paymentStatus: "paid" | "unpaid" | "partial" | "unknown";
  currency: string | null;
  tax: string | null;
  bankAccountRef: string | null;
  raw: Record<string, unknown>;
  /** Facture fournisseur : lignes incluses dans la pièce, sinon null (lues à part). */
  lines: PennylaneLine[] | null;
  /** Transaction : catégories embarquées ; facture fournisseur : null (lues à part, GET /supplier_invoices/{id}/categories). */
  categories: PennylaneCategoryLink[] | null;
}

/** Facture annulée ou archivée (`archived_at`, aussi posé par ALTAIR quand Pennylane ne la connaît plus). */
export function cancelledInPennylane(o: Record<string, unknown>): boolean {
  const st = String(pick(o, ["payment_status", "status"]) ?? "").toLowerCase();
  return /^(cancelled|archived)$/.test(st) || !!pick(o, ["archived_at"]);
}

/**
 * Pièces qui ne sont pas des créances ou des dettes (brouillon, annulée, devis, bon de commande, archivée) : jamais comptées
 * à payer ni à encaisser (audit Finance F-19), jamais proposées pour justifier un paiement (C19-187).
 */
export function notDueInPennylane(o: Record<string, unknown>): boolean {
  const st = String(pick(o, ["payment_status", "status"]) ?? "").toLowerCase();
  return (
    cancelledInPennylane(o) ||
    /^(draft|proforma|estimate_\w+|shipping_order|purchasing_order)$/.test(st) ||
    pick(o, ["draft"]) === true
  );
}

export function mapRecord(kind: PennylaneKind, o: Record<string, unknown>): PennylaneRecord | null {
  const id = text(pick(o, ["id", "v2_id", "source_id"]), 100);
  if (!id) return null;
  if (kind === "bank_account") {
    return {
      kind,
      externalId: id,
      number: null,
      label: text(pick(o, ["name", "label"]), 150),
      thirdParty: null,
      date: null,
      dueDate: null,
      amount: amount(pick(o, ["balance"])),
      remaining: null,
      paymentStatus: "unknown",
      currency: text(pick(o, ["currency"]), 3),
      tax: null,
      bankAccountRef: id,
      lines: null,
      categories: null,
      raw: o,
    };
  }
  // Avoir : montant toujours négatif dans ALTAIR. Pennylane ne documente pas le signe ; écrit en positif, l'avoir passait
  // pour une facture à payer ou à encaisser (C19-209).
  const credit = kind !== "transaction" && isCreditNote(o, "0");
  const signed = (v: string | null) => (v !== null && credit && new D(v).gt(0) ? Money.of(v).negate().toFixed() : v);
  const amt = signed(amount(pick(o, ["amount", "currency_amount", "total_amount", "amount_with_tax"])));
  let remaining = amount(pick(o, ["remaining_amount_with_tax", "remaining_amount", "currency_remaining_amount"]));
  // Vraies données (18/12/2026) : Pennylane donne le reste à payer d'une facture fournisseur en négatif
  // (montant positif). Le reste prend le signe du montant : positif pour une facture, négatif pour un avoir.
  if (
    remaining &&
    amt &&
    !Money.of(remaining).isZero() &&
    Money.of(remaining).isNegative() !== Money.of(amt).isNegative()
  )
    remaining = Money.of(remaining).negate().toFixed();
  const st = String(pick(o, ["payment_status", "status"]) ?? "").toLowerCase();
  const paidFlag = pick(o, ["paid", "is_paid", "fully_paid"]);
  let paymentStatus: PennylaneRecord["paymentStatus"] = "unknown";
  if (kind !== "transaction" && !notDueInPennylane(o)) {
    if (paidFlag === true || PAID_PAYMENT_STATUSES.has(st) || /^payée?$/.test(st)) paymentStatus = "paid";
    else if (/partial/.test(st)) paymentStatus = "partial";
    else if (paidFlag === false || /(to_be_paid|unpaid|late|upcoming|not_paid|pending|à payer)/.test(st))
      paymentStatus = "unpaid";
    else if (remaining) paymentStatus = Money.of(remaining).isZero() ? "paid" : "unpaid";
    if (paymentStatus === "paid" && !remaining) remaining = "0.0000";
  }
  let tax: string | null = null;
  if (kind !== "transaction") {
    const ht = signed(amount(pick(o, ["currency_amount_before_tax", "amount_before_tax"])));
    if (amt && ht && (!pick(o, ["currency"]) || pick(o, ["currency"]) === "EUR"))
      tax = Money.of(amt).sub(Money.of(ht)).toFixed();
    else tax = signed(amount(pick(o, ["tax", "currency_tax"])));
  }
  return {
    kind,
    externalId: id,
    number: text(pick(o, ["invoice_number", "number"]), 100),
    label: text(pick(o, ["label", "filename", "description"])),
    thirdParty: text(
      pick(
        o,
        kind === "supplier_invoice"
          ? ["supplier.name", "supplier_name", "thirdparty.name"]
          : kind === "customer_invoice"
            ? ["customer.name", "customer_name", "thirdparty.name"]
            : ["thirdparty.name", "bank_account.name"],
      ),
      150,
    ),
    date: day(pick(o, ["date", "invoice_date", "emitted_at"])),
    dueDate: kind === "transaction" ? null : day(pick(o, ["deadline", "due_date"])),
    amount: amt,
    remaining,
    paymentStatus,
    currency: text(pick(o, ["currency"]), 3),
    tax,
    bankAccountRef: kind === "transaction" ? text(pick(o, ["bank_account.id", "bank_account_id"]), 100) : null,
    raw: o,
    lines: kind === "supplier_invoice" ? embeddedLines(o) : null,
    categories: kind === "transaction" ? embeddedCategories(o) : null,
  };
}

/** Nom d'un fournisseur ou d'un client lu par GET /suppliers/{id} ou /customers/{id} (champ « name »). */
export function parseThirdPartyName(body: unknown): string | null {
  const o = (body ?? {}) as Record<string, unknown>;
  return text(pick(o, ["name", "label"]), 150);
}

/* ───────── Lignes d'une facture fournisseur ───────── */

export type PennylaneLine = {
  label: string;
  reference: string | null;
  quantity: string | null;
  unit: string | null;
  unitPriceHt: string | null;
  lineHt: string | null;
  vatRate: string | null;
};

/** Lignes déjà incluses dans la pièce (champ « invoice_lines » ou « lines »), sinon null : à lire à part. */
export function embeddedLines(o: Record<string, unknown>): PennylaneLine[] | null {
  const v = pick(o, ["invoice_lines", "lines", "invoice_lines.items"]);
  const arr = Array.isArray(v)
    ? v
    : v && typeof v === "object" && Array.isArray((v as { items?: unknown }).items)
      ? (v as { items: unknown[] }).items
      : null;
  return arr ? mapLines(arr) : null;
}

/** Lecture tolérante des lignes (noms de champs à confirmer au premier appel réel). Une ligne sans libellé est ignorée. */
export function mapLines(items: unknown[]): PennylaneLine[] {
  const out: PennylaneLine[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const label = text(pick(o, ["label", "product.label", "description", "product.name"]), 300);
    if (!label) continue;
    out.push({
      label,
      reference: text(pick(o, ["product.reference", "reference", "product_reference", "sku"]), 60),
      quantity: amount(pick(o, ["quantity"])),
      unit: text(pick(o, ["unit", "product.unit"]), 30),
      unitPriceHt: amount(
        pick(o, [
          "unit_price_before_tax",
          "raw_currency_unit_price",
          "unit_price",
          "product.price_before_tax",
          "price_before_tax",
        ]),
      ),
      lineHt: amount(
        pick(o, [
          "currency_amount_before_tax",
          "amount_before_tax",
          "total_before_tax",
          "currency_tax_exclusive_amount",
          "tax_exclusive_amount",
        ]),
      ),
      vatRate: text(pick(o, ["vat_rate", "product.vat_rate"]), 20),
    });
  }
  return out;
}

function defaultFetcher(): Fetcher {
  if (process.env.ALTAIR_PENNYLANE_TRANSPORT === "mock") return fetcherFictif;
  return async (url, init) => {
    const r = await appelExterne(url, {
      method: init.method ?? "GET",
      headers: init.headers,
      ...(init.body ? { body: init.body } : {}),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    return { status: r.status, headers: r.headers, text: () => r.text() };
  };
}

/** F-27 : on ne télécharge une pièce que depuis une adresse https publique (jamais une IP, localhost ou un réseau interne). */
export function safeFileUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    !h.includes(".")
  )
    return false;
  if (/^\d+(\.\d+){3}$/.test(h) || h.startsWith("[") || h.includes(":")) return false;
  return true;
}
