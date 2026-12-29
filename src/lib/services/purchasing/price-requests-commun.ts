import { pasTropGrand, tropGrand } from "@/lib/format/nombre-trop-grand";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { priceRequestMail } from "@/lib/mail/messages";
import { hashToken } from "@/lib/services/core/auth";
import { teamMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class PriceRequestError extends DomainError {}

export const R = schema.priceRequests,
  L = schema.priceRequestLines,
  RS = schema.priceRequestSuppliers,
  RO = schema.priceRequestOffers;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const amount = z
  .string()
  .trim()
  .transform((v) => typedNumber(v, ""))
  .refine(pasTropGrand, tropGrand("Quantité"))
  .refine((v) => /^\d{1,9}(\.\d{1,4})?$/.test(v), "Quantité illisible (ex. 2,5).");
/** Prix proposé : vide = ne peut pas fournir. */
export const price = z
  .string()
  .trim()
  .transform((v) => typedNumber(v))
  .refine(
    (v) => v === "" || /^\d{1,9}(\.\d{1,6})?$/.test(v),
    "Prix invalide (ex. 12,50 ; vide si vous ne pouvez pas fournir)",
  )
  // « 0 » veut dire « je n'en ai pas » : pris pour un prix, il gagnait le comparatif et passait au catalogue (C03-239).
  .refine(
    (v) => !/^0+(\.0+)?$/.test(v),
    "Un prix à 0 € n'est pas accepté : laissez vide si vous ne pouvez pas fournir.",
  );

/* ───────── Création, envoi, réponses ───────── */

export async function loadRequest(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new PriceRequestError("Demande de prix introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new PriceRequestError("Demande de prix introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}

export interface SupplierLink {
  supplierId: string;
  name: string;
  email: string | null;
  link: string;
  emailed: boolean;
  mailto: string | null;
}

/** Nouveau lien personnel pour chaque fournisseur indiqué (l'ancien cesse de fonctionner), e-mail en file si demandé. */
export async function issueLinks(
  tx: Tx,
  ctx: AccessContext,
  r: typeof R.$inferSelect,
  rows: { id: string; supplierId: string }[],
  appUrl: string,
  email: boolean,
): Promise<SupplierLink[]> {
  const sups = await tx
    .select({
      id: schema.suppliers.id,
      name: schema.suppliers.name,
      email: schema.suppliers.email,
      orderEmail: schema.suppliers.orderEmail,
    })
    .from(schema.suppliers)
    .where(
      inArray(
        schema.suppliers.id,
        rows.map((x) => x.supplierId),
      ),
    );
  const [est] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, r.establishmentId));
  const [n] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(L)
    .where(eq(L.requestId, r.id));
  const cfg = email ? await teamMailConfig(ctx.organizationId, tx) : null; // AC-06 : boîte ALTAIR en secours
  const out: SupplierLink[] = [];
  for (const row of rows) {
    const found = sups.find((x) => x.id === row.supplierId)!;
    // Contact de la fiche, à défaut la première boîte « commandes » : sinon le fournisseur passait pour « sans e-mail ».
    const s = { ...found, email: found.email || orderMailboxes(found)[0] || null };
    const token = randomBytes(32).toString("base64url");
    const link = `${appUrl}/demande-de-prix#jeton=${token}`;
    const mail = priceRequestMail({
      supplier: s.name,
      number: r.number,
      lines: n?.n ?? 0,
      replyBy: r.replyBy,
      neededBy: r.neededBy,
      organization: est?.name ?? "",
      link,
      note: r.note,
      sender: cfg?.senderName ?? est?.name ?? "",
    });
    const emailed =
      !!(cfg && s.email) &&
      (await enqueueMail(
        tx,
        ctx.organizationId,
        { kind: "demande_prix", to: s.email!, subject: mail.subject, text: mail.text },
        cfg,
      ));
    await tx
      .update(RS)
      .set({ tokenHash: hashToken(token), emailed: sql`${RS.emailed} OR ${emailed}` })
      .where(eq(RS.id, row.id));
    out.push({
      supplierId: s.id,
      name: s.name,
      email: s.email,
      link,
      emailed,
      mailto: s.email
        ? `mailto:${s.email}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.text)}`
        : null,
    });
  }
  return out;
}
