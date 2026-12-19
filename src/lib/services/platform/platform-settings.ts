/**
 * Réglages communs à toute la plateforme ALTAIR (une seule ligne `platform_settings`, id = 1).
 * - Inscription publique ouverte ou fermée (ouverte par défaut).
 * - Boîte d'envoi de la plateforme : la boîte Gmail connectée d'une organisation choisie (en pratique celle du porteur),
 *   qui envoie les e-mails sans organisation propre (confirmation d'inscription). Sans réglage en base, repli sur la variable
 *   d'environnement ALTAIR_PLATFORM_MAIL_ORG (identifiant court « slug » de l'organisation, pas un secret).
 *   La console (/plateforme) ne propose que les organisations de test (`is_test`, la société qui exploite ALTAIR).
 *   La boîte elle-même (platformMail) est lue dans core/mail.ts, qui dépend de ce fichier et jamais l'inverse (ARC-08).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function getPlatformSettings(dbx: DB | Tx = defaultDb) {
  const [row] = await dbx.select().from(schema.platformSettings).where(eq(schema.platformSettings.id, 1)).limit(1);
  return {
    signupOpen: row?.signupOpen ?? true,
    mailOrganizationId: row?.mailOrganizationId ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

/** Organisation choisie (réglage en base, sinon variable d'environnement), sans vérifier sa boîte. */
async function platformMailOrganizationIdUnscoped(
  dbx: DB | Tx = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null> {
  const { mailOrganizationId } = await getPlatformSettings(dbx);
  let organizationId = mailOrganizationId;
  if (!organizationId) {
    const slug = (env.ALTAIR_PLATFORM_MAIL_ORG ?? "").trim();
    if (!slug || slug.length > 200) return null;
    const [o] = z.string().uuid().safeParse(slug).success
      ? await dbx
          .select({ id: schema.organizations.id })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, slug))
          .limit(1)
      : await dbx
          .select({ id: schema.organizations.id })
          .from(schema.organizations)
          .where(eq(schema.organizations.slug, slug))
          .limit(1);
    organizationId = o?.id ?? null;
  }
  return organizationId;
}

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const platformMailOrganizationId = (...a: Parameters<typeof platformMailOrganizationIdUnscoped>) =>
  withoutTenant(() => platformMailOrganizationIdUnscoped(...a));
