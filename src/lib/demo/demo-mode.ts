/**
 * Bouton « Démonstration » du super-administrateur de la plateforme.
 *
 * Un clic ouvre une organisation de DÉMONSTRATION personnelle (`is_demo = true`), remplie par le même contenu que
 * scripts/seed-demo.ts (src/lib/demo/build.ts) : ALTAIR s'y affiche comme si tous les comptes étaient reliés
 * (caisse, comptabilité, banque, Google, Meta, plateformes de réservation), avec un historique couvrant l'année précédente
 * (comparaisons N-1) et le mois en cours. Un second clic revient à la vraie organisation.
 *
 * Garde-fous :
 * - réservé au super-administrateur (`users.platform_admin`) ;
 * - les données vivent UNIQUEMENT dans l'organisation de démonstration (jamais mélangées à une organisation réelle) ;
 * - rien ne part à l'extérieur depuis une démonstration : aucune connexion réelle n'y est enregistrée (aucun jeton),
 *   l'envoi d'e-mails y est coupé (mail.ts), les notifications push aussi (notification-center.ts), les publications Google,
 *   Meta et avis sont déjà refusées pour `is_demo` ;
 * - la démonstration est reconstruite une fois par jour (dates relatives à aujourd'hui) ; la précédente est effacée
 *   par le parcours de suppression des sociétés (purgeScope), puis suspendue. Le journal d'audit n'est jamais effacé.
 */
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull, like } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/audit";
import { purgeScope } from "@/lib/services/establishment-deletion";
import { todayParis } from "@/lib/web/scope";
import { populateDemoOrganization } from "./build";
import { SHOWCASE_SLUG_PREFIX } from "./showcase-slug";
import { withoutTenant } from "@/lib/db/tenant";

export class DemoModeError extends Error {}

export const DEMO_MODE_NAME = "ALTAIR Démo";
const PREFIX = SHOWCASE_SLUG_PREFIX;
const userKey = (userId: string) => userId.replace(/-/g, "").slice(0, 12);
/** Préfixe des adresses des démonstrations d'un utilisateur, et celui du jour. */
export const demoSlugPrefix = (userId: string, day?: string) => `${PREFIX}${userKey(userId)}-${day ? day.replace(/-/g, "") + "-" : ""}`;

interface DemoUser { id: string; platformAdmin: boolean }

/** Démonstrations (non suspendues) dont l'utilisateur est membre. */
async function userDemos(userId: string, dbx: DB) {
  const O = schema.organizations;
  return dbx.select({ id: O.id, slug: O.slug }).from(O)
    .innerJoin(schema.memberships, and(eq(schema.memberships.organizationId, O.id), eq(schema.memberships.userId, userId)))
    .where(and(eq(O.isDemo, true), isNull(O.suspendedAt), like(O.slug, `${demoSlugPrefix(userId)}%`)));
}

/** Efface les données d'une démonstration périmée (sociétés et établissements), retire l'accès et la suspend. */
async function retireDemoOrganizationUnscoped(userId: string, organizationId: string, dbx: DB = defaultDb) {
  await dbx.transaction(async (tx) => {
    const [org] = await tx.select({ isDemo: schema.organizations.isDemo }).from(schema.organizations).where(eq(schema.organizations.id, organizationId)).for("update");
    if (!org?.isDemo) throw new DemoModeError("Seule une organisation de démonstration peut être effacée ainsi.");
    const ests = await tx.select({ id: schema.establishments.id }).from(schema.establishments).where(eq(schema.establishments.organizationId, organizationId));
    const scope = ests.map((e) => e.id);
    const companies = await tx.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.organizationId, organizationId));
    for (const c of companies) {
      const { blockers } = await purgeScope(tx, { table: "companies", id: c.id, organizationId }, scope);
      if (blockers.length) throw new DemoModeError(`Démonstration précédente non effacée : ${blockers.join(", ")}.`);
    }
    await tx.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, organizationId));
    await tx.delete(schema.memberships).where(eq(schema.memberships.organizationId, organizationId));
    await writeAudit(tx, { organizationId, userId, action: "demo.retire", entityType: "organization", entityId: organizationId });
  });
}

/**
 * Organisation de démonstration du jour pour ce super-administrateur : réutilisée si elle existe, sinon créée et remplie
 * (quelques secondes). Les démonstrations des jours précédents sont effacées.
 */
async function ensureDemoOrganizationUnscoped(user: DemoUser, today = todayParis(), dbx: DB = defaultDb): Promise<{ organizationId: string; created: boolean }> {
  if (!user.platformAdmin) throw new DemoModeError("Le mode démonstration est réservé au super-administrateur.");
  const todayPrefix = demoSlugPrefix(user.id, today);
  const existing = await userDemos(user.id, dbx);
  const current = existing.find((o) => o.slug.startsWith(todayPrefix));
  for (const old of existing.filter((o) => o !== current)) {
    try { await retireDemoOrganization(user.id, old.id, dbx); } catch (e) { console.error("[démonstration] effacement de l'ancienne démonstration", e); }
  }
  if (current) return { organizationId: current.id, created: false };

  const [org] = await dbx.insert(schema.organizations).values({ name: DEMO_MODE_NAME, slug: `${todayPrefix}${randomBytes(3).toString("hex")}`, isDemo: true }).returning({ id: schema.organizations.id });
  const ctx: AccessContext = { userId: user.id, organizationId: org!.id, role: "owner", establishmentIds: null };
  // Membre avant le remplissage (certains services vérifient que les destinataires sont membres).
  await dbx.insert(schema.memberships).values({ userId: user.id, organizationId: org!.id, role: "owner" });
  try {
    await populateDemoOrganization(ctx, today, (line) => console.info(`[démonstration] ${line}`), { showcase: true });
  } catch (e) {
    // Démonstration incomplète : jamais ouverte (accès retiré), suspendue.
    await dbx.update(schema.organizations).set({ suspendedAt: new Date() }).where(eq(schema.organizations.id, org!.id));
    await dbx.delete(schema.memberships).where(eq(schema.memberships.organizationId, org!.id));
    throw e;
  }
  await writeAudit(dbx, { organizationId: org!.id, userId: user.id, action: "demo.create", entityType: "organization", entityId: org!.id, after: { day: today } });
  return { organizationId: org!.id, created: true };
}

/** Ouvre la démonstration dans la session courante. */
async function enterDemoModeUnscoped(user: DemoUser, sessionId: string, fromOrganizationId: string | null, dbx: DB = defaultDb) {
  const { organizationId, created } = await ensureDemoOrganization(user, todayParis(), dbx);
  await dbx.update(schema.sessions).set({ organizationId }).where(and(eq(schema.sessions.id, sessionId), eq(schema.sessions.userId, user.id)));
  await writeAudit(dbx, { organizationId, userId: user.id, action: "demo.enter", entityType: "organization", entityId: organizationId, after: { from: fromOrganizationId, created } });
  return { organizationId, created };
}

/** Quitte la démonstration : retour à la société de test du super-administrateur (sinon sa première organisation réelle). */
async function leaveDemoModeUnscoped(userId: string, sessionId: string, dbx: DB = defaultDb): Promise<string | null> {
  const O = schema.organizations;
  const [real] = await dbx.select({ id: O.id }).from(schema.memberships).innerJoin(O, eq(O.id, schema.memberships.organizationId))
    .where(and(eq(schema.memberships.userId, userId), eq(O.isDemo, false), isNull(O.suspendedAt)))
    .orderBy(desc(O.isTest), O.name).limit(1);
  if (!real) return null;
  await dbx.update(schema.sessions).set({ organizationId: real.id }).where(and(eq(schema.sessions.id, sessionId), eq(schema.sessions.userId, userId)));
  await writeAudit(dbx, { organizationId: real.id, userId, action: "demo.leave", entityType: "organization", entityId: real.id });
  return real.id;
}

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-170). */
export const retireDemoOrganization = (...a: Parameters<typeof retireDemoOrganizationUnscoped>) => withoutTenant(() => retireDemoOrganizationUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-170). */
export const ensureDemoOrganization = (...a: Parameters<typeof ensureDemoOrganizationUnscoped>) => withoutTenant(() => ensureDemoOrganizationUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-170). */
export const enterDemoMode = (...a: Parameters<typeof enterDemoModeUnscoped>) => withoutTenant(() => enterDemoModeUnscoped(...a));

/** Sans isolation des restaurants (RLS) : traitement de la plateforme qui traverse les organisations (ADR-170). */
export const leaveDemoMode = (...a: Parameters<typeof leaveDemoModeUnscoped>) => withoutTenant(() => leaveDemoModeUnscoped(...a));
