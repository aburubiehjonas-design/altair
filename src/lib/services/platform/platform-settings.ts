/**
 * Réglages communs à toute la plateforme ALTAIR (une seule ligne `platform_settings`, id = 1).
 * - Inscription publique ouverte ou fermée (ouverte par défaut).
 * - Boîte d'envoi de la plateforme : la boîte Gmail connectée d'une organisation choisie (en pratique celle du porteur),
 *   qui envoie les e-mails sans organisation propre (confirmation d'inscription). Sans réglage en base, repli sur la variable
 *   d'environnement ALTAIR_PLATFORM_MAIL_ORG (identifiant court « slug » de l'organisation, pas un secret).
 *   La console (/plateforme) ne propose que les organisations de test (`is_test`, la société qui exploite ALTAIR).
 *   `isTest` est renvoyé : « mot de passe oublié » n'utilise cette boîte que si elle appartient à une organisation de test.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { activeMailConfig, type MailConfig } from "@/lib/services/core/mail";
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

/** Organisation qui envoie les e-mails de la plateforme, et sa boîte si elle est connectée et testée. */
async function platformMailUnscoped(
  dbx: DB | Tx = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<{ organizationId: string; cfg: MailConfig; isTest: boolean } | null> {
  if (!encryptionAvailable()) return null;
  const organizationId = await platformMailOrganizationId(dbx, env);
  if (!organizationId) return null;
  const [org] = await dbx
    .select({
      isTest: schema.organizations.isTest,
      isDemo: schema.organizations.isDemo,
      suspendedAt: schema.organizations.suspendedAt,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, organizationId))
    .limit(1);
  if (!org || org.isDemo || org.suspendedAt) return null;
  const cfg = await activeMailConfig(organizationId, dbx);
  return cfg ? { organizationId, cfg, isTest: org.isTest } : null;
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
export const platformMail = (...a: Parameters<typeof platformMailUnscoped>) =>
  withoutTenant(() => platformMailUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-180). */
export const platformMailOrganizationId = (...a: Parameters<typeof platformMailOrganizationIdUnscoped>) =>
  withoutTenant(() => platformMailOrganizationIdUnscoped(...a));
