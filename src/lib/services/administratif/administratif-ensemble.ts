/**
 * Papiers de tous les restaurants d'un compte (audit 360° chantier 05, C05-017) : pour chaque établissement visible, ce qui
 * est expiré, à renouveler bientôt ou jamais déposé. Seuls les documents déposés sont lus (les pièces tenues par un module HACCP
 * ou RH ouvert, ou par Affichage, se regardent dans chaque restaurant) : trois requêtes légères par établissement, quatre à la fois.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { PIECES } from "@/lib/administratif/catalogue";
import { mapLimit } from "@/lib/db/concurrency";
import { adminBoard, toHandle, type PieceView } from "@/lib/services/administratif/administratif-board";
import { openPacks } from "@/lib/services/administratif/administratif-annuaire";
import { listEstablishments } from "@/lib/services/account/structure";

/** Sans le module HACCP ou RH, ses pièces se déposent comme les autres : un contrat nuisibles expiré doit compter (C05-065). */
const depositedCodes = (packs: readonly string[]) =>
  PIECES.filter((p) => p.source === "document" || (p.source !== "affichage" && !packs.includes(p.source))).map(
    (p) => p.code,
  );

export interface PapersRow {
  id: string;
  name: string;
  expired: number;
  /** À renouveler ou à vérifier. */
  soon: number;
  missing: number;
  /** Le document le plus urgent, à nommer sur la ligne. */
  first: Pick<PieceView, "label" | "detail"> | null;
}

/** Jamais déposé : ni présent, ni expiré. */
const isToDeposit = (p: PieceView) => p.state === "manquant" && !(p.days !== null && p.days < 0);

/**
 * Les papiers que l'accueil annonce « à déposer » (C08-188) : jamais déposés, et à déposer ici. Ceux qu'un module ouvert
 * ou Affichage tient à jour restent dans « À traiter ».
 */
export async function papersToDeposit(ctx: AccessContext, pieces: readonly PieceView[], dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  assertPermission(ctx, "documents.view");
  const here = new Set(depositedCodes(await openPacks(ctx, dbx)));
  return toHandle(pieces).filter((p) => isToDeposit(p) && here.has(p.code));
}

/** Compte d'un restaurant : une pièce n'est comptée qu'une fois, « expiré » passe avant « manquant ». */
export function papersCount(pieces: readonly PieceView[]): Omit<PapersRow, "id" | "name"> {
  const todo = toHandle(pieces);
  const expired = todo.filter((p) => p.days !== null && p.days < 0 && p.state === "manquant").length;
  const missing = todo.filter(isToDeposit).length;
  return { expired, missing, soon: todo.length - expired - missing, first: todo[0] ?? null };
}

/** Les restaurants visibles, le plus urgent d'abord. */
export async function groupPapers(
  ctx: AccessContext,
  opts: { now?: Date; /** Seulement ces restaurants, parmi ceux de la personne. */ ids?: readonly string[] } = {},
  dbx: DB = defaultDb,
): Promise<PapersRow[]> {
  assertPermission(ctx, "compliance.view");
  assertPermission(ctx, "documents.view");
  const only = depositedCodes(await openPacks(ctx, dbx));
  const ests = (await listEstablishments(ctx, dbx)).filter((r) => !opts.ids || opts.ids.includes(r.e.id));
  const rows = await mapLimit(dbx, ests, 4, async ({ e }): Promise<PapersRow> => {
    // Sans filtre `only`, tous les modules seraient lus pour chaque restaurant.
    const b = await adminBoard(ctx, e.id, { only, now: opts.now, withOthers: true }, dbx);
    return { id: e.id, name: e.name, ...papersCount([...b.pieces, ...b.others]) };
  });
  return rows.sort(
    (a, b) => b.expired - a.expired || b.soon - a.soon || b.missing - a.missing || a.name.localeCompare(b.name, "fr"),
  );
}
