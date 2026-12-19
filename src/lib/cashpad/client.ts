/**
 * Caisse Cashpad (v0.634.11) : lecture des ventes clôturées d'un établissement, en lecture seule.
 *
 * Ce que l'on sait de l'API (aucune documentation publique de Cashpad ; à confirmer au premier appel réel, K-670) :
 * - Les accès se demandent au support Cashpad (support@cashpad.fr) ou au revendeur, établissement par établissement :
 *   identifiant d'installation (« Installation ID » ou « Site ID ») et, selon les intégrateurs, une adresse de serveur
 *   (« Base Url ») — pages d'aide Chift, Skello et Belorder lues le 19/12/2026.
 * - Connecteur libre « tap-cashpad » (uptilab2, licence AGPL, lu le 19/12/2026, aucun code repris) : API « salesdata »
 *   v2 sous https://www6.cashpad.net/api/salesdata/v2/<installation>/, identifiants passés en paramètres
 *   `apiuser_email` et `apiuser_token`, routes `archives` (liste des clôtures, `start_sequential_id`),
 *   `archive_content` (contenu d'une clôture : tickets, lignes, paiements, TVA), `live_data` (journée en cours,
 *   non clôturée). Les montants y sont des nombres : euros ou centimes, non précisé, d'où la confirmation demandée
 *   au restaurant au premier test (voir `amountCandidates`).
 * Rien n'est jamais écrit chez Cashpad : la caisse reste la caisse officielle (données fiscales jamais modifiées).
 */
import { D } from "@/lib/finance";
import { DomainError } from "@/lib/errors";

export class CashpadError extends DomainError {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

export const CASHPAD_PROVIDER = "cashpad";
/** Serveur utilisé par le connecteur libre lu le 19/12/2026 ; Cashpad peut en donner un autre (« Base Url »). */
export const CASHPAD_DEFAULT_BASE = "https://www6.cashpad.net";
const API_PATH = "/api/salesdata/v2";
/** Délai d'attente d'une réponse : une page ne reste jamais bloquée par la caisse. */
const TIMEOUT_MS = 20_000;

export type Fetcher = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<{ status: number; text(): Promise<string> }>;

export interface CashpadAccess {
  baseUrl: string;
  installationId: string;
  email: string;
  token: string;
}

/**
 * Adresse du serveur Cashpad : https seulement, et seulement un nom en cashpad.net, cashpad.fr ou cashpad.io
 * (jamais une adresse interne : le serveur d'ALTAIR n'appelle que Cashpad). Rend l'origine seule, sans chemin.
 */
export function normalizeBaseUrl(raw: string): string {
  const s = raw.trim() || CASHPAD_DEFAULT_BASE;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new CashpadError("Adresse du serveur Cashpad illisible : copiez celle donnée par Cashpad.");
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port)
    throw new CashpadError("Adresse du serveur Cashpad refusée : elle doit commencer par https://.");
  const host = u.hostname.toLowerCase();
  if (!/^([a-z0-9-]+\.)*cashpad\.(net|fr|io)$/.test(host))
    throw new CashpadError("Adresse refusée : ALTAIR n'appelle que les serveurs de Cashpad (…cashpad.net).");
  return `https://${host}`;
}

export const validInstallationId = (s: string) => /^[A-Za-z0-9_-]{1,80}$/.test(s);
export const validEmail = (s: string) => s.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
export const validToken = (s: string) => /^[\w.~+/=-]{8,500}$/.test(s);

function explainStatus(status: number): string {
  if (status === 401 || status === 403)
    return "Cashpad refuse ces identifiants : vérifiez l'e-mail et la clé API donnés par Cashpad.";
  if (status === 404) return "Identifiant d'installation inconnu chez Cashpad : vérifiez-le avec le support Cashpad.";
  if (status === 400) return "Cashpad ne trouve pas cette clôture.";
  if (status === 429) return "Cashpad demande d'attendre un peu : la lecture reprendra toute seule.";
  if (status >= 500) return "Le serveur Cashpad ne répond pas correctement pour l'instant : nouvel essai plus tard.";
  return `Réponse inattendue de Cashpad (code ${status}).`;
}

function defaultFetcher(): Fetcher {
  return async (url, init) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(url, { headers: init.headers, signal: ctrl.signal, redirect: "error", cache: "no-store" });
      return { status: r.status, text: () => r.text() };
    } finally {
      clearTimeout(t);
    }
  };
}

async function cashpadGet(
  a: CashpadAccess,
  route: "archives" | "archive_content" | "live_data",
  params: Record<string, string>,
  fetcher: Fetcher = defaultFetcher(),
): Promise<unknown> {
  const q = new URLSearchParams({ ...params, apiuser_email: a.email, apiuser_token: a.token });
  const url = `${normalizeBaseUrl(a.baseUrl)}${API_PATH}/${encodeURIComponent(a.installationId)}/${route}?${q}`;
  let res;
  try {
    res = await fetcher(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new CashpadError("Cashpad injoignable depuis le serveur ALTAIR (réseau ou délai dépassé).");
  }
  if (res.status < 200 || res.status >= 300) throw new CashpadError(explainStatus(res.status), res.status);
  let body: unknown;
  try {
    body = JSON.parse(await res.text());
  } catch {
    throw new CashpadError("Réponse illisible de Cashpad.");
  }
  return body && typeof body === "object" && "data" in body ? (body as { data: unknown }).data : body;
}

// ——— Lecture prudente des champs (types inconnus tant que l'API n'est pas confirmée) ———
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown, max = 120): string | null =>
  typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) || null : null;
/** Nombre de la réponse JSON → chaîne décimale (jamais de calcul en flottant). */
const num = (v: unknown): string | null => {
  if (typeof v === "number" && Number.isFinite(v)) return new D(String(v)).toFixed();
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return v.trim();
  return null;
};
const int = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);
const named = (v: unknown) => text(obj(v)?.name);

export interface CashpadClosure {
  sequentialId: number;
  beginsAt: string | null;
  endsAt: string | null;
}

export interface CashpadTax {
  /** Taux tel que renvoyé (10, 0,1 ou 1000 selon l'API : normalisé à la conversion). */
  rate: string | null;
  withTaxes: string | null;
  withoutTaxes: string | null;
}

export interface CashpadItem {
  product: string | null;
  productCode: string | null;
  quantity: string | null;
  finalPrice: string | null;
  unitPrice: string | null;
  taxes: CashpadTax[];
}

export interface CashpadReceipt {
  ref: string;
  closedAt: string | null;
  cancelled: boolean;
  totalWithTaxes: string | null;
  seats: number | null;
  server: string | null;
  table: string | null;
  mode: string | null;
  items: CashpadItem[];
  taxes: CashpadTax[];
  payments: { method: string; amount: string }[];
}

export interface CashpadArchive {
  sequentialId: number | null;
  beginsAt: string | null;
  endsAt: string | null;
  totalWithTaxes: string | null;
  receipts: CashpadReceipt[];
}

const tax = (t: unknown): CashpadTax => {
  const o = obj(t) ?? {};
  return { rate: num(o.rate), withTaxes: num(o.total_with_taxes), withoutTaxes: num(o.total_without_taxes) };
};

export function parseReceipt(r: unknown): CashpadReceipt | null {
  const o = obj(r);
  if (!o) return null;
  const ref = text(o.sequential_id) ?? text(o.id);
  if (!ref) return null;
  return {
    ref,
    closedAt: text(o.date_closed, 40) ?? text(o.date_created, 40),
    cancelled: o.cancelled === true,
    totalWithTaxes: num(o.total_with_taxes),
    seats: int(o.nb_seats),
    server: named(o.owner),
    table: text(o.table, 40),
    mode: named(o.consumptionmode),
    items: arr(o.items).map((i) => {
      const x = obj(i) ?? {};
      const p = obj(x.product) ?? {};
      return {
        product: text(p.name),
        productCode: text(p.external_id, 60) ?? text(p.id, 60),
        quantity: num(x.quantity),
        finalPrice: num(x.final_price),
        unitPrice: num(x.unit_price),
        taxes: arr(x.taxes).map(tax),
      };
    }),
    taxes: arr(o.taxes).map(tax),
    payments: arr(o.payments).flatMap((p) => {
      const x = obj(p) ?? {};
      const amount = num(x.amount);
      const method = named(x.paymentmethod);
      return amount && method ? [{ method: method.slice(0, 40), amount }] : [];
    }),
  };
}

export function parseArchive(data: unknown): CashpadArchive {
  const o = obj(data) ?? {};
  return {
    sequentialId: int(o.sequential_id),
    beginsAt: text(o.range_begin_date, 40),
    endsAt: text(o.range_end_date, 40),
    totalWithTaxes: num(obj(o.total)?.total_with_taxes),
    receipts: arr(o.receipts)
      .map(parseReceipt)
      .filter((r): r is CashpadReceipt => !!r),
  };
}

/** Liste des clôtures depuis `after` (exclue), triées par numéro. */
export async function listClosures(a: CashpadAccess, after: number | null, fetcher?: Fetcher) {
  const data = await cashpadGet(
    a,
    "archives",
    after !== null ? { start_sequential_id: String(after + 1) } : {},
    fetcher,
  );
  return arr(data)
    .map((x) => {
      const o = obj(x) ?? {};
      const id = int(o.sequential_id);
      return id === null
        ? null
        : { sequentialId: id, beginsAt: text(o.range_begin_date, 40), endsAt: text(o.range_end_date, 40) };
    })
    .filter((c): c is CashpadClosure => !!c && (after === null || c.sequentialId > after))
    .sort((x, y) => x.sequentialId - y.sequentialId);
}

export async function fetchArchive(a: CashpadAccess, sequentialId: number, fetcher?: Fetcher) {
  return parseArchive(await cashpadGet(a, "archive_content", { sequential_id: String(sequentialId) }, fetcher));
}

export interface CashpadLive {
  totalWithTaxes: string | null;
  totalWithoutTaxes: string | null;
  receipts: number | null;
  cancelledReceipts: number | null;
  seats: number | null;
  payments: { method: string; amount: string }[];
}

/** Journée en cours (non clôturée) : affichée seulement, jamais enregistrée (elle peut encore changer). */
export async function fetchLive(a: CashpadAccess, fetcher?: Fetcher): Promise<CashpadLive | null> {
  const o = obj(await cashpadGet(a, "live_data", {}, fetcher));
  if (!o) return null;
  const t = obj(o.total) ?? {};
  const byMethod = new Map<string, D>();
  for (const p of arr(o.payments)) {
    const x = obj(p) ?? {};
    const m = named(x.paymentmethod);
    const v = num(x.amount);
    if (m && v) byMethod.set(m, (byMethod.get(m) ?? new D(0)).plus(v));
  }
  return {
    totalWithTaxes: num(t.total_with_taxes),
    totalWithoutTaxes: num(t.total_without_taxes),
    receipts: int(t.nb_receipts),
    cancelledReceipts: int(t.nb_cancelled_receipts),
    seats: int(t.nb_seats),
    payments: [...byMethod].map(([method, v]) => ({ method, amount: v.toFixed() })),
  };
}

/** Unité des montants renvoyés : confirmée une fois par le restaurant sur un vrai chiffre (K-670). */
export type AmountUnit = "eur" | "cents";
export const toEuros = (raw: string, unit: AmountUnit): D =>
  unit === "cents" ? new D(raw).div(100).toDecimalPlaces(2) : new D(raw).toDecimalPlaces(2);
/** Les deux lectures possibles d'un montant, pour la question posée au restaurant. */
export const amountCandidates = (raw: string) => ({ eur: toEuros(raw, "eur"), cents: toEuros(raw, "cents") });
