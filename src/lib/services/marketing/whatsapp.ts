/**
 * Marketing › WhatsApp (v0.447, demande du porteur du 14/12/2026 : annoncer une soirée jazz, faire réserver le menu de la
 * Saint-Valentin…). Gratuit seulement : numéro du restaurant pour le bouton « Écrire sur WhatsApp » et annonce prête à
 * partager depuis l'application WhatsApp Business (lien wa.me). Rien n'est envoyé par ALTAIR.
 * v0.477 (Jonas, 15/12/2026 : « enlève les messages promotionnels ») : l'envoi automatique par l'API Cloud de Meta (payant par
 * message) est retiré. v0.583 (audit Marketing MK-15) : migration 0258 efface les identifiants Meta de `whatsapp_settings` et vide
 * `whatsapp_sends` (aucun envoi depuis la v0.477, le planificateur ne les lit plus).
 * Droits : lecture `marketing.view`, réglage du numéro `marketing.manage` ; établissement vérifié ; réglage audité.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { waNumber } from "@/lib/whatsapp/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

export class WhatsappError extends Error {}
const WS = schema.whatsappSettings;

/** Clients d'accord WhatsApp, avec un téléphone, venus réserver dans cet établissement (un par numéro). */
async function audience(organizationId: string, establishmentId: string, dbx: DB) {
  const c = schema.customers,
    r = schema.reservations;
  const rows = await dbx
    .select({ phone: c.phone })
    .from(c)
    .where(
      and(
        eq(c.organizationId, organizationId),
        eq(c.consentWhatsapp, true),
        isNull(c.anonymizedAt),
        sql`coalesce(${c.phone}, '') <> ''`,
        sql`exists (select 1 from ${r} where ${r.customerId} = ${c.id} and ${r.establishmentId} = ${establishmentId})`,
      ),
    );
  return new Set(rows.map((x) => waNumber(x.phone)).filter(Boolean)).size;
}

export async function getWhatsapp(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select({ contactPhone: WS.contactPhone })
    .from(WS)
    .where(and(eq(WS.establishmentId, establishmentId), eq(WS.organizationId, ctx.organizationId)));
  return { contactPhone: s?.contactPhone ?? null, audience: await audience(ctx.organizationId, establishmentId, dbx) };
}

/** Numéro du bouton « Écrire sur WhatsApp » (vide = bouton retiré). */
export async function saveContactPhone(ctx: AccessContext, establishmentId: string, raw: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const phone = raw.trim() ? waNumber(raw) : null;
  if (raw.trim() && !phone)
    throw new WhatsappError("Numéro invalide : écrivez-le comme sur votre téléphone (06…) ou au format +33….");
  const v = { contactPhone: phone, updatedBy: ctx.userId, updatedAt: new Date() };
  await dbx
    .insert(WS)
    .values({ establishmentId, organizationId: ctx.organizationId, ...v })
    .onConflictDoUpdate({ target: WS.establishmentId, set: v, where: eq(WS.organizationId, ctx.organizationId) });
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "whatsapp.contact",
    entityType: "establishment",
    entityId: establishmentId,
    after: { phone: phone ? `…${phone.slice(-4)}` : null },
  });
  return phone;
}
