/**
 * Liste « Bien démarrer » de la page d'accueil, pour un restaurant inscrit depuis la page publique.
 * Chaque étape est cochée d'après les données réellement saisies (jamais à la main) et mène à la page qui la complète.
 * Cashpad reste « bientôt » : aucun accès à son API pour l'instant (INTEGRATION_REGISTRY.md), donc aucune fausse connexion.
 */
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "./audit";
import { PENNYLANE_PROVIDER } from "./pennylane";

export type StartStep = { key: string; label: string; hint: string; href: string | null; done: boolean; optional?: boolean; soon?: boolean };

const exists = async (q: Promise<unknown[]>) => (await q).length > 0;

export async function gettingStarted(ctx: AccessContext, dbx: DB = defaultDb): Promise<{ show: boolean; steps: StartStep[]; done: number; total: number }> {
  assertPermission(ctx, "structure.manage");
  const org = ctx.organizationId;
  const [o] = await dbx.select({ isDemo: schema.organizations.isDemo, createdVia: schema.organizations.createdVia, dismissed: schema.organizations.onboardingDismissedAt })
    .from(schema.organizations).where(eq(schema.organizations.id, org)).limit(1);
  if (!o || o.isDemo || o.createdVia !== "inscription" || o.dismissed) return { show: false, steps: [], done: 0, total: 0 };
  const e = schema.establishments;
  const [siret, employer, hours, employee, supplier, sales, charges, budget, members, pennylane] = await Promise.all([
    exists(dbx.select({ id: e.id }).from(e).where(and(eq(e.organizationId, org), isNotNull(e.siret), isNotNull(e.addressLine), isNotNull(e.postalCode))).limit(1)),
    exists(dbx.select({ id: e.id }).from(e).innerJoin(schema.companies, eq(schema.companies.id, e.companyId))
      .where(and(eq(e.organizationId, org), isNotNull(e.apeCode), sql`coalesce(${schema.companies.hrSettings}->>'representativeName', '') <> ''`)).limit(1)),
    exists(dbx.select({ id: schema.reservationServices.id }).from(schema.reservationServices).where(eq(schema.reservationServices.organizationId, org)).limit(1)),
    exists(dbx.select({ id: schema.employees.id }).from(schema.employees).where(eq(schema.employees.organizationId, org)).limit(1)),
    exists(dbx.select({ id: schema.suppliers.id }).from(schema.suppliers).where(eq(schema.suppliers.organizationId, org)).limit(1)),
    exists(dbx.select({ id: schema.salesImportBatches.id }).from(schema.salesImportBatches).where(and(eq(schema.salesImportBatches.organizationId, org), eq(schema.salesImportBatches.status, "completed"))).limit(1)),
    exists(dbx.select({ id: schema.expenseEntries.id }).from(schema.expenseEntries).where(and(eq(schema.expenseEntries.organizationId, org), isNull(schema.expenseEntries.deletedAt))).limit(1)),
    exists(dbx.select({ id: schema.monthlyBudgets.id }).from(schema.monthlyBudgets).where(eq(schema.monthlyBudgets.organizationId, org)).limit(1)),
    dbx.select({ n: sql<number>`count(*)::int` }).from(schema.memberships).where(eq(schema.memberships.organizationId, org)),
    exists(dbx.select({ id: schema.integrationConnections.id }).from(schema.integrationConnections)
      .where(and(eq(schema.integrationConnections.organizationId, org), eq(schema.integrationConnections.provider, PENNYLANE_PROVIDER), isNotNull(schema.integrationConnections.secretEnc))).limit(1)),
  ]);
  const steps: StartStep[] = [
    { key: "siret", label: "SIRET et adresse de l'établissement", hint: "Repris sur les contrats, devis et documents.", href: "/equipe/employeur", done: siret },
    { key: "employeur", label: "Fiche de la société : représentant légal et code APE", hint: "Mentions obligatoires des documents d'employeur.", href: "/equipe/employeur", done: employer },
    { key: "horaires", label: "Horaires d'ouverture et services", hint: "Midi, soir : servent aux réservations.", href: "/reservations/horaires", done: hours },
    { key: "salarie", label: "Premier salarié", hint: "Fiche salarié, contrat, planning.", href: "/equipe/nouveau", done: employee },
    { key: "fournisseur", label: "Premier fournisseur", hint: "Pour saisir vos factures d'achat et vos commandes.", href: "/fournisseurs", done: supplier },
    { key: "ventes", label: "Premier import des ventes", hint: "Fichier exporté de votre caisse (modèle fourni).", href: "/ventes", done: sales },
    { key: "charges", label: "Charges fixes", hint: "Loyer, énergie, assurances : pour calculer le résultat estimé.", href: "/finance/charges", done: charges },
    { key: "budget", label: "Objectifs du mois (budget)", hint: "Chiffre d'affaires visé, coûts cibles.", href: "/finance/budget", done: budget },
    { key: "equipe", label: "Inviter un collaborateur", hint: "Associé, directeur, comptable…", href: "/administration", done: (members[0]?.n ?? 0) > 1 },
    { key: "pennylane", label: "Relier Pennylane (facultatif)", hint: "Jeton « Lecture seule » : rien n'est écrit dans Pennylane.", href: "/banque/pennylane", done: pennylane, optional: true },
    { key: "cashpad", label: "Relier la caisse Cashpad", hint: "Bientôt : accès à l'API de Cashpad pas encore obtenu. En attendant, importez vos ventes en fichier.", href: null, done: false, optional: true, soon: true },
  ];
  const required = steps.filter((s) => !s.optional);
  return { show: true, steps, done: required.filter((s) => s.done).length, total: required.length };
}

/** Masque la liste pour toute l'organisation (choix de la direction, tracé dans l'audit). */
export async function dismissGettingStarted(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.organizations).set({ onboardingDismissedAt: new Date() }).where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "organization.onboarding_dismiss", entityType: "organization", entityId: ctx.organizationId });
  });
}
