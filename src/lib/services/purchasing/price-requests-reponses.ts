import { pluriel } from "@/lib/format/pluriel";
import { eq, sql, and, asc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { moduleOuvert } from "@/lib/services/core/access";
import { hasPermission, type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { D, stockQuantity } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { hashToken, sousLimite } from "@/lib/services/core/auth";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import {
  price,
  type Tx,
  RS,
  L,
  PriceRequestError,
  RO,
  R,
  loadRequest,
  isUuid,
} from "@/lib/services/purchasing/price-requests-commun";

const answerSchema = z.object({
  name: z.string().trim().min(2, "Indiquez votre nom").max(120),
  note: z
    .string()
    .trim()
    .max(1000, "Message trop long")
    .optional()
    .transform((v) => v || null),
  prices: z.record(z.string(), price),
});

async function saveOffers(tx: Tx, organizationId: string, rs: typeof RS.$inferSelect, prices: Record<string, string>) {
  const lines = await tx.select({ id: L.id }).from(L).where(eq(L.requestId, rs.requestId));
  const known = new Set(lines.map((l) => l.id));
  if (Object.keys(prices).some((k) => !known.has(k))) throw new PriceRequestError("Ligne inconnue.");
  const values = lines.map((l) => ({
    organizationId,
    requestSupplierId: rs.id,
    lineId: l.id,
    unitPriceHt: prices[l.id] ? new D(prices[l.id]!).toFixed(6) : null,
  }));
  if (values.every((x) => x.unitPriceHt === null) && !Object.keys(prices).length)
    throw new PriceRequestError("Indiquez au moins un prix.");
  await tx
    .insert(RO)
    .values(values)
    .onConflictDoUpdate({
      target: [RO.requestSupplierId, RO.lineId],
      set: { unitPriceHt: sql`excluded.unit_price_ht`, updatedAt: new Date() },
    });
  return values.filter((x) => x.unitPriceHt !== null).length;
}

async function byToken(token: string, dbx: DB | Tx) {
  if (!token || token.length > 256) throw new PriceRequestError("Lien invalide.");
  const [rs] = await dbx
    .select()
    .from(RS)
    .where(eq(RS.tokenHash, hashToken(token)))
    .limit(1);
  const [r] = rs
    ? await dbx
        .select()
        .from(R)
        // Achats masqué : personne ne lirait la réponse du fournisseur (C14-277).
        .where(and(eq(R.id, rs.requestId), moduleOuvert(R.organizationId, "achats")))
    : [];
  if (!rs || !r) throw new PriceRequestError("Ce lien n'est plus valable.");
  return { rs, r };
}

/** Vue du fournisseur (lien personnel) : produits, quantités, sa réponse déjà donnée. Aucune donnée d'un autre fournisseur. */
export async function publicPriceRequest(token: string, dbx: DB = defaultDb) {
  const { rs, r } = await byToken(token, dbx);
  const [est] = await dbx
    .select({ name: schema.establishments.name, city: schema.establishments.city })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const [sup] = await dbx
    .select({ name: schema.suppliers.name })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.id, rs.supplierId));
  const lines = await dbx.select().from(L).where(eq(L.requestId, r.id)).orderBy(asc(L.position));
  const offers = await dbx
    .select({ lineId: RO.lineId, unitPriceHt: RO.unitPriceHt })
    .from(RO)
    .where(eq(RO.requestSupplierId, rs.id));
  const mine = new Map(offers.map((o) => [o.lineId, o.unitPriceHt]));
  return {
    restaurant: est?.name ?? "",
    city: est?.city ?? null,
    supplier: sup?.name ?? "",
    number: r.number,
    title: r.title,
    replyBy: r.replyBy,
    neededBy: r.neededBy,
    note: r.note,
    open: r.status === "envoyee",
    answeredAt: rs.answeredAt?.toISOString() ?? null,
    answeredName: rs.answeredName,
    lines: lines.map((l) => ({
      id: l.id,
      label: l.label,
      unit: l.unit,
      amount: l.amount,
      packSize: l.packSize,
      packLabel: l.packLabel,
      quantity: stockQuantity(l).toString(),
      unitPriceHt: mine.get(l.id) ?? null,
    })),
  };
}

/** Envois au plus par lien et par 24 heures : chaque réponse s'inscrit au journal du restaurant, qui ne s'efface pas. */
export const ANSWERS_PER_DAY = 20;
/** Une réponse corrigée dans la foulée ne prévient pas les acheteurs une seconde fois : le comparatif est déjà à jour. */
const NOTICE_GAP_MS = 15 * 60_000;

/** Réponse en ligne du fournisseur ; modifiable tant que la demande est ouverte. Prévient les acheteurs. */
export async function answerPriceRequest(token: string, input: z.input<typeof answerSchema>, dbx: DB = defaultDb) {
  const v = answerSchema.parse(input);
  const { rs: link } = await byToken(token, dbx);
  // Compté par lien et non par connexion : c'est le lien, transmissible, qui ouvre l'écriture.
  return sousLimite(
    {
      ip: `demande-de-prix:${link.id}`,
      kind: "prix_reponse",
      minutes: 1440,
      max: ANSWERS_PER_DAY,
      refus: () =>
        new PriceRequestError("Votre réponse a été modifiée trop de fois aujourd'hui : appelez le restaurant."),
    },
    dbx,
    () => saveAnswer(token, v, dbx),
  );
}

function saveAnswer(token: string, v: z.output<typeof answerSchema>, dbx: DB) {
  return dbx.transaction(async (tx) => {
    const { rs, r } = await byToken(token, tx);
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, r.id)).for("update");
    if (locked?.status !== "envoyee")
      throw new PriceRequestError("Cette demande de prix est close : merci, le restaurant a déjà choisi.");
    const priced = await saveOffers(tx, r.organizationId, rs, v.prices);
    await tx
      .update(RS)
      .set({ answeredAt: new Date(), answeredVia: "en_ligne", answeredName: v.name, answerNote: v.note })
      .where(eq(RS.id, rs.id));
    await writeAudit(tx, {
      organizationId: r.organizationId,
      userId: null,
      action: "price_request.answer",
      entityType: "price_request",
      entityId: r.id,
      after: { supplierId: rs.supplierId, priced, name: v.name },
    });
    if (rs.answeredAt && Date.now() - rs.answeredAt.getTime() < NOTICE_GAP_MS)
      return { organizationId: r.organizationId, priced };
    const [sup] = await tx
      .select({ name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(eq(schema.suppliers.id, rs.supplierId));
    try {
      const to = (await membersWithAccess(tx, r.organizationId, r.establishmentId))
        .filter((m) => m.access && hasPermission(m.subject, "purchases.manage"))
        .map((m) => m.id);
      await notify(tx, r.organizationId, to, {
        kind: "demande_prix_reponse",
        establishmentId: r.establishmentId,
        title: `${sup?.name ?? "Un fournisseur"} a répondu à la demande de prix ${r.number}`,
        body: `${pluriel(priced, "prix proposé")}. Le comparatif est à jour.`,
        href: `/achats/demandes-de-prix/${r.id}`,
      });
    } catch (e) {
      console.error("[demande de prix] notification", e);
    }
    return { organizationId: r.organizationId, priced };
  });
}

/** Réponse reçue par téléphone ou par e-mail, saisie par l'acheteur. */
export async function recordPriceAnswer(
  ctx: AccessContext,
  id: string,
  supplierId: string,
  prices: Record<string, string>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.manage");
  const r = await loadRequest(ctx, id, dbx);
  if (r.status !== "envoyee" && r.status !== "brouillon") throw new PriceRequestError("Cette demande est close.");
  const parsed = z.record(z.string(), price).parse(prices);
  await dbx.transaction(async (tx) => {
    // Attribuée ou annulée entre-temps : aucun prix n'y entre plus (C12-381).
    const [locked] = await tx.select({ status: R.status }).from(R).where(eq(R.id, r.id)).for("update");
    if (locked?.status !== "envoyee" && locked?.status !== "brouillon")
      throw new PriceRequestError("Cette demande est close.");
    const [rs] = await tx
      .select()
      .from(RS)
      .where(
        and(
          eq(RS.requestId, id),
          eq(RS.supplierId, isUuid(supplierId) ? supplierId : "00000000-0000-0000-0000-000000000000"),
        ),
      );
    if (!rs) throw new PriceRequestError("Fournisseur non consulté pour cette demande.");
    const priced = await saveOffers(tx, ctx.organizationId, rs, parsed);
    await tx
      .update(RS)
      .set({ answeredAt: new Date(), answeredVia: "saisie", answeredName: null })
      .where(eq(RS.id, rs.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "price_request.record",
      entityType: "price_request",
      entityId: id,
      after: { supplierId, priced },
    });
  });
}
