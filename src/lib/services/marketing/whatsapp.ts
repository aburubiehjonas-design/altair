/**
 * Marketing › WhatsApp (v0.447, demande du porteur du 14/12/2026 : annoncer une soirée jazz, faire réserver le menu de la
 * Saint-Valentin…). Gratuit seulement : numéro du restaurant pour le bouton « Écrire sur WhatsApp » et annonce prête à
 * partager depuis l'application WhatsApp Business (lien wa.me). Rien n'est envoyé par ALTAIR.
 * v0.477 (Jonas, 15/12/2026 : « enlève les messages promotionnels ») : l'envoi automatique par l'API Cloud de Meta (payant par
 * message) est retiré. v0.583 (audit Marketing MK-15) : migration 0258 efface les identifiants Meta de `whatsapp_settings` et vide
 * `whatsapp_sends` (aucun envoi depuis la v0.477, le planificateur ne les lit plus).
 * Droits : lecture `marketing.view`, réglage du numéro `marketing.manage` ; établissement vérifié ; réglage audité.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { isFrenchLandline, waNumber } from "@/lib/whatsapp/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { notRefusedElsewhere } from "@/lib/services/reservations/customers-effacement";
import { closingSoon } from "@/lib/services/marketing/post-facts";
import { todayParis } from "@/lib/web/scope";
import { DomainError } from "@/lib/errors";

export class WhatsappError extends DomainError {}
const WS = schema.whatsappSettings;

/**
 * Clients d'accord WhatsApp, avec un téléphone, qui ont une réservation ou une carte de fidélité dans cet établissement (un
 * par numéro). Même règle que la newsletter : une fiche sans rien nulle part ne se montre qu'avec l'accès à tous.
 */
async function audienceRows(ctx: AccessContext, establishmentId: string, dbx: DB) {
  const c = schema.customers,
    r = schema.reservations,
    lc = schema.loyaltyCards;
  const booked = sql`exists (select 1 from ${r} where ${r.customerId} = ${c.id} and ${r.establishmentId} = ${establishmentId})`;
  const card = sql`exists (select 1 from ${lc} where ${lc.customerId} = ${c.id} and ${lc.establishmentId} = ${establishmentId})`;
  const nowhere = sql`not exists (select 1 from ${r} where ${r.customerId} = ${c.id}) and not exists (select 1 from ${lc} where ${lc.customerId} = ${c.id})`;
  const rows = await dbx
    .select({ firstName: c.firstName, lastName: c.lastName, phone: c.phone })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        eq(c.consentWhatsapp, true),
        isNull(c.anonymizedAt),
        sql`coalesce(${c.phone}, '') <> ''`,
        notRefusedElsewhere("whatsapp"),
        ctx.establishmentIds === null ? sql`(${booked} or ${card} or (${nowhere}))` : sql`(${booked} or ${card})`,
      ),
    )
    .orderBy(asc(c.lastName), asc(c.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName ?? "",
      ),
    );
  const seen = new Set<string>();
  const out: { firstName: string | null; lastName: string; number: string }[] = [];
  for (const x of rows) {
    const n = waNumber(x.phone);
    // Un fixe français n'a pas WhatsApp : le contact importé ne recevrait rien (même règle que les SMS).
    if (!n || isFrenchLandline(n) || seen.has(n)) continue;
    seen.add(n);
    out.push({ firstName: x.firstName, lastName: x.lastName, number: n });
  }
  return out;
}

/**
 * Clients d'accord WhatsApp de l'établissement, à joindre depuis WhatsApp Business (audit Marketing MK-14, v0.584 :
 * ALTAIR recueillait l'accord sans moyen de joindre ces clients). Droits marketing et clientèle ; `exported` = fichier
 * de contacts téléchargé (journal d'audit).
 */
export async function whatsappContacts(
  ctx: AccessContext,
  establishmentId: string,
  opts: { exported?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  assertPermission(ctx, "customers.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await audienceRows(ctx, establishmentId, dbx);
  if (opts.exported)
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      establishmentId,
      action: "whatsapp.contacts_export",
      entityType: "establishment",
      entityId: establishmentId,
      after: { count: rows.length },
    });
  return rows;
}

export async function getWhatsapp(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
) {
  assertPermission(ctx, "marketing.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [s] = await dbx
    .select({ contactPhone: WS.contactPhone })
    .from(WS)
    .where(and(eq(WS.establishmentId, establishmentId), eq(WS.organizationId, ctx.organizationId)));
  return {
    contactPhone: s?.contactPhone ?? null,
    audience: (await audienceRows(ctx, establishmentId, dbx)).length,
    /** Congés proches ou en cours : dits avant l'annonce, comme pour la newsletter et les publicités (C04-341). */
    away: await closingSoon(ctx.organizationId, establishmentId, today, dbx),
  };
}

/** Numéro du bouton « Écrire sur WhatsApp » (vide = bouton retiré). */
export async function saveContactPhone(ctx: AccessContext, establishmentId: string, raw: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const phone = raw.trim() ? waNumber(raw) : null;
  if (raw.trim() && !phone)
    throw new WhatsappError("Numéro invalide : écrivez-le comme sur votre téléphone (06…) ou au format +33….");
  const v = { contactPhone: phone, updatedBy: ctx.userId, updatedAt: new Date() };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(WS)
      .values({ establishmentId, organizationId: ctx.organizationId, ...v })
      .onConflictDoUpdate({ target: WS.establishmentId, set: v, where: eq(WS.organizationId, ctx.organizationId) });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "whatsapp.contact",
      entityType: "establishment",
      entityId: establishmentId,
      after: { phone: phone ? `…${phone.slice(-4)}` : null },
    });
  });
  return phone;
}
