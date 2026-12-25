/**
 * Comptabilité Pennylane dans ALTAIR (lot 5, lu le 17/12/2026 sur pennylane.readme.io) : écritures et leurs lignes
 * (GET /ledger_entries, /ledger_entries/{id}/ledger_entry_lines), journaux (GET /journals), exports FEC et grand livre
 * (POST puis GET /exports/fecs|general_ledgers, lien valable 30 minutes). Lecture seule de la comptabilité : ALTAIR
 * ne passe aucune écriture comptable (le comptable reste maître des écritures).
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { openPennylaneToken } from "@/lib/pennylane/token";
import {
  PennylaneError,
  pennylaneGet,
  pennylaneList,
  pennylaneWrite,
  safeFileUrl,
  type Fetcher,
} from "@/lib/pennylane/client";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { connection } from "@/lib/services/finance/pennylane-commun";
import { isCalendarDay } from "@/lib/format/date-heure";

/**
 * FEC et grand livre = toute la comptabilité de l'établissement : droit « Documents restreints (banque, impôts) »
 * (direction et comptable), pas le simple « voir la finance » (audit sécurité N-09, v0.593).
 */
export const EXPORT_PERMISSION = "documents.sensitive" as const;
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : null);

async function tokenFor(ctx: AccessContext, establishmentId: string, dbx: DB) {
  assertPermission(ctx, "accounting.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connection(ctx, establishmentId, dbx);
  if (!c?.secretEnc || c.status === "disabled") return null;
  return openPennylaneToken(c.secretEnc);
}

export interface Journal {
  id: string;
  code: string;
  label: string;
}

export async function listJournals(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<Journal[] | null> {
  const token = await tokenFor(ctx, establishmentId, dbx);
  if (!token) return null;
  const { items } = await pennylaneList(token, "/journals", fetcher);
  return items
    .map((o) => ({
      id: str(o.id) ?? "",
      code: (str(o.code) ?? "").slice(0, 10),
      label: (str(o.label) ?? "").slice(0, 100),
    }))
    .filter((j) => /^\d+$/.test(j.id));
}

export interface LedgerEntry {
  id: string;
  date: string | null;
  label: string;
  pieceNumber: string | null;
  journalId: string | null;
}

/** Écritures d'une période (50 par page, curseur Pennylane), les plus récentes d'abord. */
export async function listLedgerEntries(
  ctx: AccessContext,
  establishmentId: string,
  opts: { from: string; to: string; journalId?: string | null; cursor?: string | null },
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ entries: LedgerEntry[]; next: string | null } | null> {
  if (!isCalendarDay(opts.from) || !isCalendarDay(opts.to)) throw new PennylaneError("Période invalide.", 422);
  const token = await tokenFor(ctx, establishmentId, dbx);
  if (!token) return null;
  const filter: { field: string; operator: string; value: string }[] = [
    { field: "date", operator: "gteq", value: opts.from },
    { field: "date", operator: "lteq", value: opts.to },
  ];
  if (opts.journalId && /^\d+$/.test(opts.journalId))
    filter.push({ field: "journal_id", operator: "eq", value: opts.journalId });
  const params: Record<string, string> = { filter: JSON.stringify(filter), sort: "-date", limit: "50" };
  if (opts.cursor && /^[\w=-]{1,200}$/.test(opts.cursor)) params.cursor = opts.cursor;
  const body = (await pennylaneGet(token, "/ledger_entries", params, fetcher)) as {
    items?: unknown;
    next_cursor?: unknown;
    has_more?: unknown;
  };
  const items = Array.isArray(body?.items) ? (body.items as Record<string, unknown>[]) : [];
  return {
    entries: items
      .map((o) => ({
        id: str(o.id) ?? "",
        date: typeof o.date === "string" && isCalendarDay(o.date) ? o.date : null,
        label: (str(o.label) ?? "").slice(0, 200),
        pieceNumber: str(o.piece_number),
        journalId: str((o.journal as Record<string, unknown> | null)?.id),
      }))
      .filter((e) => /^\d+$/.test(e.id)),
    next: body?.has_more && typeof body.next_cursor === "string" ? body.next_cursor : null,
  };
}

export interface LedgerLine {
  account: string | null;
  label: string;
  /** null : montant absent ou illisible chez Pennylane (« Donnée manquante », jamais 0). */
  debit: string | null;
  credit: string | null;
}

/** Toutes les lignes d'une écriture (compte, libellé, débit, crédit) : au-delà de 100, les pages suivantes sont lues aussi. */
export async function ledgerEntryLines(
  ctx: AccessContext,
  establishmentId: string,
  entryId: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<LedgerLine[] | null> {
  if (!/^\d+$/.test(entryId)) return null;
  const token = await tokenFor(ctx, establishmentId, dbx);
  if (!token) return null;
  const { items } = await pennylaneList(token, `/ledger_entries/${entryId}/ledger_entry_lines`, fetcher);
  const amount = (v: unknown) => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : null);
  return items.map((o) => ({
    account: str((o.ledger_account as Record<string, unknown> | null)?.number),
    label: (str(o.label) ?? "").slice(0, 200),
    debit: amount(o.debit),
    credit: amount(o.credit),
  }));
}

export type ExportKind = "fec" | "gl";
const EXPORT_PATH: Record<ExportKind, string> = { fec: "/exports/fecs", gl: "/exports/general_ledgers" };

/** Demander un export à Pennylane (FEC ou grand livre) pour une période ; rend son identifiant. */
export async function requestExport(
  ctx: AccessContext,
  establishmentId: string,
  kind: ExportKind,
  from: string,
  to: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<string> {
  if (!isCalendarDay(from) || !isCalendarDay(to) || to < from) throw new PennylaneError("Période invalide.", 422);
  // Toute la comptabilité d'un coup : réservé à qui voit les documents restreints (audit sécurité N-09).
  assertPermission(ctx, EXPORT_PERMISSION);
  const token = await tokenFor(ctx, establishmentId, dbx);
  if (!token) throw new PennylaneError("Pennylane n'est pas connecté pour cet établissement.", null, "introuvable");
  const j = (await pennylaneWrite(
    token,
    "POST",
    EXPORT_PATH[kind],
    { period_start: from, period_end: to },
    fetcher,
  )) as Record<string, unknown> | null;
  const id = str(j?.id) ?? "";
  if (!/^\d+$/.test(id)) throw new PennylaneError("Pennylane n'a pas rendu l'export.");
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: `pennylane.export.${kind}`,
    entityType: "establishment",
    entityId: establishmentId,
    establishmentId,
    before: null,
    after: { from, to, pennylaneId: id },
  });
  return id;
}

/** État d'un export : en préparation, prêt (lien de téléchargement, 30 minutes) ou en erreur. */
export async function exportStatus(
  ctx: AccessContext,
  establishmentId: string,
  kind: ExportKind,
  id: string,
  dbx: DB = defaultDb,
  fetcher?: Fetcher,
): Promise<{ status: "pending" | "ready" | "error"; url: string | null } | null> {
  if (!/^\d+$/.test(id)) return null;
  assertPermission(ctx, EXPORT_PERMISSION);
  const token = await tokenFor(ctx, establishmentId, dbx);
  if (!token) return null;
  const j = (await pennylaneGet(token, `${EXPORT_PATH[kind]}/${id}`, {}, fetcher)) as Record<string, unknown>;
  const status = j?.status === "ready" ? "ready" : j?.status === "error" ? "error" : "pending";
  const url = typeof j?.file_url === "string" && safeFileUrl(j.file_url) ? j.file_url : null;
  return { status: status === "ready" && !url ? "pending" : status, url };
}
