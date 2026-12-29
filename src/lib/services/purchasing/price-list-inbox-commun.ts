import { pushTo } from "@/lib/cache/memo";
import { eq, and, isNull } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type PendingPriceLine } from "@/lib/db/schema/achats";
import { type AccessContext, hasPermission } from "@/lib/auth/permissions";
import { loadAccessContext } from "@/lib/services/core/access";
import { type PreviewLine, previewPriceList, applyPriceList } from "@/lib/services/purchasing/price-import";
import { type PriceListRow } from "@/lib/imports/price-list";
import { recognizeSupplier } from "@/lib/imports/price-list-text";
import { DomainError } from "@/lib/errors";
import { supplierFromSender, autoDecision } from "@/lib/purchasing/price-list-inbox";

export class PriceListInboxError extends DomainError {}

/** E-mail lu dans la boîte (fourni par `imap-inbox.ts`, ou simulé dans les tests). */
export interface InboxMessage {
  messageId: string;
  from: string | null;
  /** Expéditeur prouvé par Gmail (`senderAuthenticated`) ; absent ou false : aucun prix ne s'applique seul. */
  senderVerified?: boolean;
  subject: string | null;
  date: Date;
  recipients: string[];
  attachments: { fileName: string; mime: string; size: number; content: Uint8Array }[];
  /** Pièce (ou e-mail entier, nom absent) au-dessus de la limite de poids : pas lue, signalée au restaurant. */
  tooHeavy?: { fileName: string | null };
}
/** E-mail vu par ses seuls en-têtes, avant tout téléchargement. */
export type InboxHeader = { messageId: string; tokens: string[] };
/** `aLire` répond, dans l'ordre reçu, si chaque e-mail mérite d'être téléchargé. */
export type InboxFetcher = (
  box: { user: string; pass: string },
  since: Date,
  aLire: (list: InboxHeader[]) => Promise<boolean[]>,
) => Promise<InboxMessage[]>;

export type Inbox = typeof schema.priceListInboxes.$inferSelect;

/* ───────────── Traitement d'un e-mail ───────────── */

/** Comptes clients visés par une adresse : établissements du groupe (ou l'établissement), rangés par compte. */
export async function targetsOf(inbox: Inbox, dbx: DB): Promise<Map<string, string[]>> {
  const E = schema.establishments;
  const rows = inbox.groupId
    ? await dbx
        .select({ orgId: E.organizationId, id: E.id })
        .from(schema.establishmentGroupEstablishments)
        .innerJoin(E, eq(E.id, schema.establishmentGroupEstablishments.establishmentId))
        .where(eq(schema.establishmentGroupEstablishments.groupId, inbox.groupId))
    : await dbx.select({ orgId: E.organizationId, id: E.id }).from(E).where(eq(E.id, inbox.establishmentId!));
  const out = new Map<string, string[]>();
  for (const r of rows) pushTo(out, r.orgId, r.id);
  return out;
}

/**
 * Personne au nom de laquelle les prix sont appliqués dans un compte : qui a créé l'adresse s'il est membre, sinon un gérant du
 * groupe, sinon un membre de la direction ; toujours quelqu'un qui a le droit de gérer les produits (stock.manage).
 */
export async function actorIn(orgId: string, inbox: Inbox, dbx: DB): Promise<AccessContext | null> {
  const managers = inbox.groupId
    ? (
        await dbx
          .select({ userId: schema.establishmentGroupManagers.userId })
          .from(schema.establishmentGroupManagers)
          .where(eq(schema.establishmentGroupManagers.groupId, inbox.groupId))
      ).map((r) => r.userId)
    : [];
  const members = (
    await dbx
      .select({ userId: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, orgId))
      .orderBy(schema.memberships.createdAt)
  ).map((m) => m.userId);
  const order = [...new Set([...(inbox.createdBy ? [inbox.createdBy] : []), ...managers, ...members])];
  for (const userId of order) {
    const ctx = await loadAccessContext(userId, orgId, dbx);
    if (ctx && hasPermission(ctx, "stock.manage")) return ctx;
  }
  return null;
}

export type OrgOutcome = {
  organizationId: string;
  status: "appliquee" | "a_verifier" | "fournisseur_inconnu" | "erreur";
  supplierId: string | null;
  applied: number;
  increases: number;
  pending: PendingPriceLine[];
};

/** Taux écrit dans le fichier ; sans lui, la fiche garde le sien ou reçoit celui de sa famille. */
const fileRate = (l: PreviewLine) => (l.vat?.from === "fichier" ? { vatRate: l.vat.rate } : {});
export const pendingLine = (
  l: PreviewLine,
  variation: string | null,
  reason: PendingPriceLine["reason"],
): PendingPriceLine => ({
  line: l.line,
  ref: l.ref,
  name: l.name,
  rawPrice: l.rawPrice,
  itemId: l.item?.id ?? null,
  itemName: l.item?.name ?? null,
  unit: l.item?.unit ?? null,
  ...fileRate(l),
  newPrice: l.newPrice,
  oldPrice: l.oldPrice,
  variation,
  reason,
});

/** Lignes gardées au plus par mercuriale. */
export const PENDING_MAX = 300;
/**
 * Lignes gardées : celles qu'on peut appliquer d'abord, puis les produits reconnus sans prix, puis les inconnus. Un tarif de
 * 2 000 lignes dont 40 seulement concernent le restaurant remplissait la liste d'inconnus et perdait ces 40-là (C03-200).
 */
export function keptPending(lines: PendingPriceLine[]) {
  const rank = (p: PendingPriceLine) => (p.itemId ? (p.newPrice ? 0 : 1) : 2);
  return [...lines].sort((a, b) => rank(a) - rank(b)).slice(0, PENDING_MAX);
}

export async function applyInOrg(
  orgId: string,
  ctx: AccessContext | null,
  msg: InboxMessage,
  file: { fileName: string; rows: PriceListRow[]; text: string },
  effectiveDate: string,
  dbx: DB,
): Promise<OrgOutcome> {
  const base = { organizationId: orgId, supplierId: null, applied: 0, increases: 0, pending: [] };
  if (!ctx) return { ...base, status: "erreur" };
  const suppliers = await dbx
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      email: schema.suppliers.email,
      orderEmail: schema.suppliers.orderEmail,
    })
    .from(schema.suppliers)
    .where(
      and(
        eq(schema.suppliers.organizationId, orgId),
        isNull(schema.suppliers.archivedAt),
        isNull(schema.suppliers.deletedAt),
      ),
    );
  const bySender = supplierFromSender(suppliers, msg.from);
  const supplier =
    bySender ?? recognizeSupplier(suppliers, file.fileName, `${msg.subject ?? ""}\n${msg.from ?? ""}\n${file.text}`);
  // Application seule réservée à l'adresse (ou au domaine d'entreprise) d'un fournisseur de la fiche, prouvée par Gmail :
  // un nom dans l'objet ou un « De » tapé à la main ne suffisent pas (audit sécurité du 21/12/2026).
  const trusted = !!bySender && msg.senderVerified === true;
  if (!supplier) return { ...base, status: "fournisseur_inconnu" as const };
  const preview = await previewPriceList(ctx, supplier.id, file.rows, "unit", dbx);
  const toApply: { itemId: string; priceHt: string; ref: string | null; unit: string }[] = [];
  const pending: PendingPriceLine[] = [];
  for (const l of preview) {
    const variation = l.variation?.toString() ?? null;
    const d = autoDecision({
      status: l.status,
      itemId: l.item?.id ?? null,
      newPrice: l.newPrice,
      variation,
      trusted,
    });
    if (d === "appliquer") {
      // Prix inchangé : rien à écrire (l'historique ne garde que les changements).
      if (l.status !== "identique")
        toApply.push({ itemId: l.item!.id, priceHt: l.newPrice!, ref: l.ref, unit: l.item!.unit, ...fileRate(l) });
    } else pending.push(pendingLine(l, variation, d));
  }
  let applied = 0,
    increases = 0;
  if (toApply.length) {
    const r = await applyPriceList(
      ctx,
      supplier.id,
      { fileName: `${file.fileName} (reçue par e-mail)`.slice(0, 200), effectiveDate, basis: "unit", lines: toApply },
      dbx,
    );
    // Prix plus ancien que le prix en cours : dans l'historique seulement, pas « mis à jour » (C03-332).
    applied = r.applied - r.outdated;
    increases = r.increases;
  }
  return {
    organizationId: orgId,
    supplierId: supplier.id,
    status: pending.length ? ("a_verifier" as const) : ("appliquee" as const),
    applied,
    increases,
    pending: keptPending(pending),
  };
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
