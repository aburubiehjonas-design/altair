/**
 * Dates limites des lots reçus (DLC et DDM, ex-DLUO) : saisies à la réception d'une commande ou à la main, alerte de
 * péremption et déclencheur d'automatisation « peremption ». Le reste d'un lot en stock est ESTIMÉ (premier entré, premier
 * sorti) à partir du stock de l'établissement : ALTAIR ne trace pas la sortie de chaque lot. Aucune donnée n'est jetée ni
 * déclarée en perte automatiquement. Chaque fonction : permission, filtrage organization_id, contrôle d'établissement,
 * audit pour toute écriture.
 */
import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { groupBy } from "@/lib/cache/memo";
import { writeAudit } from "@/lib/services/core/audit";
import { closeForSettledLotsTx } from "@/lib/services/haccp/haccp-corrective";
import { requireEstablishment } from "@/lib/services/core/scope";
import { inflowDaysUnchecked } from "@/lib/services/purchasing/stocks-mouvements";
import { uniteChangeeUnchecked } from "@/lib/services/purchasing/stock-commun";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { getRotationSettings } from "@/lib/services/purchasing/theoretical-stock";
import { allocateFifo, lotsInCurrentUnitUnchecked } from "@/lib/services/haccp/stock-expiry-auto";
import { DLC_TROP_LOIN, dlcTropLoin } from "@/lib/haccp/rules";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { lotDuCode } from "@/lib/stock/gs1";

export class ExpiryError extends DomainError {}

export const EXPIRY_KINDS = [
  { code: "dlc", label: "DLC", long: "Date limite de consommation" },
  { code: "ddm", label: "DDM", long: "Date de durabilité minimale (ex-DLUO)" },
] as const;
export const CLOSE_REASONS = [
  { code: "ecoule", label: "Écoulé (consommé)" },
  { code: "perte", label: "Jeté (perte déjà déclarée)" },
  { code: "retour", label: "Rendu au fournisseur" },
  { code: "erreur", label: "Saisie erronée" },
] as const;
export const closeReasonLabel = (r: string) => CLOSE_REASONS.find((x) => x.code === r)?.label ?? r;
export const expiryKindLabel = (k: string) => EXPIRY_KINDS.find((x) => x.code === k)?.label ?? k;

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const qty = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine(pasTropGrand, tropGrand("Quantité"))
  .refine((v) => /^\d{1,13}(\.\d{1,4})?$/.test(v) && new D(v).gt(0), "Quantité invalide (ex. 2,5)");
/** Une douchette y écrit parfois tout le code du carton : seul le lot est gardé, sinon un rappel ne le retrouve pas (C01-382). */
const lotNo = z
  .string()
  .trim()
  .max(60, "N° de lot : 60 caractères au maximum")
  .optional()
  .nullable()
  .transform((v) => (v ? lotDuCode(v) : null));

/** Date limite saisie sur une ligne de réception : vide = aucune. */
export const receptionExpirySchema = z.object({
  expiresOn: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date limite incomplète : choisissez le jour, le mois et l'année.")
    // Année mal tapée (C01-390) : le lot ne prévenait plus jamais, et le registre HACCP refusait toute la livraison.
    .refine((v) => v === null || !dlcTropLoin(v), DLC_TROP_LOIN),
  kind: z
    .enum(["dlc", "ddm"])
    .optional()
    .nullable()
    .transform((v) => v ?? "dlc"),
  lotNumber: lotNo,
});
export type ReceptionExpiry = z.output<typeof receptionExpirySchema>;

export const expiryLotSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  itemId: z.string().uuid("Produit obligatoire"),
  kind: z.enum(["dlc", "ddm"], { message: "Type de date : DLC ou DDM" }),
  expiresOn: isoDate.refine((v) => !dlcTropLoin(v), DLC_TROP_LOIN),
  receivedOn: isoDate,
  quantity: qty,
  /** Unité affichée à la saisie : une page restée ouverte pendant un passage en litres est refusée (C12-364). */
  unit: z.string().max(40).optional(),
  lotNumber: lotNo,
});
export type ExpiryLotInput = z.input<typeof expiryLotSchema>;

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Lots créés par une réception de commande (appelé dans la transaction de la réception, droits déjà vérifiés) :
 * une ligne reçue (quantité > 0) avec une date limite donne un lot.
 */
export async function insertReceptionLotsUnchecked(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  receivedOn: string,
  lines: { orderLineId: string; itemId: string; quantity: string; expiry: ReceptionExpiry }[],
) {
  const rows = lines
    .filter((l) => l.expiry.expiresOn && new D(l.quantity).gt(0))
    .map((l) => ({
      organizationId: ctx.organizationId,
      establishmentId,
      itemId: l.itemId,
      kind: l.expiry.kind,
      expiresOn: l.expiry.expiresOn!,
      receivedOn,
      quantity: new D(l.quantity).toFixed(4),
      lotNumber: l.expiry.lotNumber,
      orderLineId: l.orderLineId,
      createdBy: ctx.userId,
    }));
  if (!rows.length) return [];
  return tx.insert(schema.stockExpiryLots).values(rows).returning({ id: schema.stockExpiryLots.id });
}

const ARCHIVE = "Ce produit est archivé : réactivez-le avant d'ajouter un lot.";

/** Lot saisi à la main (livraison sans commande, production maison étiquetée…). */
export async function addExpiryLot(ctx: AccessContext, input: ExpiryLotInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  const data = expiryLotSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if (data.receivedOn > today()) throw new ExpiryError("La date de réception ne peut pas être dans le futur.");
  const [item] = await dbx
    .select({
      id: schema.purchaseItems.id,
      unit: schema.purchaseItems.unit,
      archivedAt: schema.purchaseItems.archivedAt,
    })
    .from(schema.purchaseItems)
    .where(and(eq(schema.purchaseItems.id, data.itemId), eq(schema.purchaseItems.organizationId, ctx.organizationId)));
  if (!item) throw new ExpiryError("Produit introuvable.", { code: "introuvable" });
  if (item.archivedAt) throw new ExpiryError(ARCHIVE);
  const shown = data.unit || item.unit;
  return dbx.transaction(async (tx) => {
    const moved = await uniteChangeeUnchecked(tx, ctx.organizationId, new Map([[item.id, shown]]));
    if (moved)
      throw new ExpiryError(
        `« ${moved.name} » se compte maintenant en ${moved.unit}, plus en ${shown} : rouvrez la page et saisissez ce lot de nouveau.`,
        { code: "conflit" },
      );
    // Produit tenu par la ligne au-dessus : archivé entre-temps, il ne reçoit plus de lot (C12-388).
    const [now] = await tx
      .select({ archivedAt: schema.purchaseItems.archivedAt })
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.id, item.id));
    if (now?.archivedAt) throw new ExpiryError(ARCHIVE);
    const [row] = await tx
      .insert(schema.stockExpiryLots)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        itemId: data.itemId,
        kind: data.kind,
        expiresOn: data.expiresOn,
        receivedOn: data.receivedOn,
        quantity: new D(data.quantity).toFixed(4),
        lotNumber: data.lotNumber,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.create",
      entityType: "stock_expiry_lot",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/** Clôt un lot (écoulé, jeté, rendu, erreur de saisie). Une perte se déclare à part (Stocks › Pertes). */
export async function closeExpiryLot(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "stock.manage");
  if (!isUuid(id)) throw new ExpiryError("Lot introuvable.", { code: "introuvable" });
  if (!CLOSE_REASONS.some((r) => r.code === reason)) throw new ExpiryError("Motif de clôture invalide.");
  const L = schema.stockExpiryLots;
  const [lot] = await dbx
    .select()
    .from(L)
    .where(and(eq(L.id, id), eq(L.organizationId, ctx.organizationId)));
  if (!lot) throw new ExpiryError("Lot introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, lot.establishmentId, dbx);
  if (lot.closedAt) throw new ExpiryError("Ce lot est déjà clos.");
  await dbx.transaction(async (tx) => {
    const r = await tx
      .update(L)
      .set({ closedReason: reason, closedAt: new Date(), closedBy: ctx.userId })
      .where(and(eq(L.id, id), isNull(L.closedAt)))
      .returning({ id: L.id });
    if (!r.length) throw new ExpiryError("Ce lot est déjà clos.");
    await closeForSettledLotsTx(tx, ctx, [id], closeReasonLabel(reason));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "stock.expiry_lot.close",
      entityType: "stock_expiry_lot",
      entityId: id,
      before: { closedAt: null },
      after: { reason },
    });
  });
  return lot;
}

export type ExpiryState = "perime" | "bientot" | "ok" | "ecoule_probable";
export interface ExpiryRow {
  lot: typeof schema.stockExpiryLots.$inferSelect;
  item: { id: string; name: string; unit: string };
  /** Reste estimé en stock (premier entré, premier sorti) ; null = inconnu (aucun inventaire validé, ou lot absent du stock). */
  remaining: D | null;
  daysLeft: number;
  state: ExpiryState;
}

export { allocateFifo };

/** Lots ouverts d'un établissement avec reste estimé et état, du plus urgent au moins urgent. Sans droit : l'appelant vérifie. */
export async function openLotsUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string,
  alertDays: number,
  dbx: DB,
): Promise<ExpiryRow[]> {
  const L = schema.stockExpiryLots;
  const stored = await dbx
    .select()
    .from(L)
    .where(and(eq(L.organizationId, ctx.organizationId), eq(L.establishmentId, establishmentId), isNull(L.closedAt)))
    .orderBy(asc(L.expiresOn));
  if (!stored.length) return [];
  const lots = await lotsInCurrentUnitUnchecked(ctx.organizationId, stored, dbx);
  const levels = await stockLevels(ctx, establishmentId, { asOf, includeArchived: true }, dbx);
  const byItem = new Map(levels.map((r) => [r.item.id, r]));
  // Lot noté à la main ou au contrôle HACCP depuis le dernier inventaire, sans entrée de stock ce jour-là : le stock ne le
  // compte pas. Réparti dessus, il passait « probablement écoulé » et sa DLC ne prévenait plus personne (CMD-350).
  const countedOn = (l: (typeof lots)[number]) => byItem.get(l.itemId)?.baseline?.date;
  const byHand = lots.filter((l) => !l.orderLineId && countedOn(l) && l.receivedOn > countedOn(l)!);
  const entered = byHand.length
    ? await inflowDaysUnchecked(
        ctx,
        establishmentId,
        byHand.map((l) => countedOn(l)!).sort()[0]!,
        [...new Set(byHand.map((l) => l.itemId))],
        dbx,
      )
    : new Set<string>();
  const outOfStock = new Set(byHand.filter((l) => !entered.has(`${l.itemId}|${l.receivedOn}`)).map((l) => l.id));
  const remaining = new Map<string, D | null>();
  for (const [itemId, xs] of groupBy(lots, (l) => l.itemId)) {
    const stock = byItem.get(itemId)?.levelQuantity ?? null;
    const inside = xs.filter((l) => !outOfStock.has(l.id));
    for (const [l, r] of allocateFifo(inside, stock)) remaining.set(l.id, r);
    // Ce que les lots comptés laissent couvre-t-il ceux-ci en entier ? Sinon, leur reste est inconnu, jamais zéro.
    const free = stock?.minus(D.sum(0, ...inside.map((l) => l.quantity))) ?? null;
    for (const [l, r] of allocateFifo(
      xs.filter((x) => outOfStock.has(x.id)),
      free,
    ))
      remaining.set(l.id, r?.eq(l.quantity) ? r : null);
  }
  const missingItems = lots.filter((l) => !byItem.has(l.itemId)).map((l) => l.itemId);
  const extra = missingItems.length
    ? await dbx
        .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name, unit: schema.purchaseItems.unit })
        .from(schema.purchaseItems)
        .where(
          and(
            eq(schema.purchaseItems.organizationId, ctx.organizationId),
            inArray(schema.purchaseItems.id, missingItems),
          ),
        )
    : [];
  const names = new Map([
    ...levels.map((r) => [r.item.id, { id: r.item.id, name: r.item.name, unit: r.item.unit }] as const),
    ...extra.map((i) => [i.id, i] as const),
  ]);
  return lots.map((lot) => {
    const rem = remaining.get(lot.id) ?? null;
    const daysLeft = daysBetween(asOf, lot.expiresOn);
    const state: ExpiryState =
      rem !== null && rem.isZero()
        ? "ecoule_probable"
        : daysLeft < 0
          ? "perime"
          : daysLeft <= alertDays
            ? "bientot"
            : "ok";
    return {
      lot,
      item: names.get(lot.itemId) ?? { id: lot.itemId, name: "Produit inconnu", unit: "" },
      remaining: rem,
      daysLeft,
      state,
    };
  });
}

/** Lots ouverts d'un établissement (page Stocks › Dates limites). */
export async function listExpiryLots(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string = today(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "stock.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const settings = await getRotationSettings(ctx, establishmentId, dbx);
  const rows = await openLotsUnchecked(ctx, establishmentId, asOf, settings.expiryAlertDays, dbx);
  const order: ExpiryState[] = ["perime", "bientot", "ok", "ecoule_probable"];
  rows.sort(
    (a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.lot.expiresOn.localeCompare(b.lot.expiresOn),
  );
  return { rows, alertDays: settings.expiryAlertDays, asOf };
}

/** Lots à signaler (périmés ou dans le préavis, avec un reste estimé non nul ou inconnu) : centre d'alertes et automatisations. */
export async function expiryAlerts(
  ctx: AccessContext,
  establishmentId: string,
  asOf: string = today(),
  dbx: DB = defaultDb,
) {
  const r = await listExpiryLots(ctx, establishmentId, asOf, dbx);
  return r.rows.filter((x) => x.state === "perime" || x.state === "bientot");
}
