/**
 * Liste « Bien démarrer » de la page d'accueil, pour un restaurant inscrit depuis la page publique.
 * Chaque étape est cochée d'après les données réellement saisies (jamais à la main) et mène à la page qui la complète.
 * « Vos logiciels » n'est coché que par un connecteur dont le test réel a réussi ; l'étape établissement exige un SIRET dont la clé est valide.
 * Cashpad reste « bientôt » : aucun accès à son API pour l'instant (INTEGRATION_REGISTRY.md), donc aucune fausse connexion.
 */
import { and, eq, gte, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { establishmentIdentityMissing } from "@/lib/structure/identifiers";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane";
import { parisDate } from "@/lib/team/clock";

export type StartStep = {
  key: string;
  label: string;
  hint: string;
  href: string | null;
  done: boolean;
  optional?: boolean;
  soon?: boolean;
};

const exists = async (q: Promise<unknown[]>) => (await q).length > 0;

export async function gettingStarted(
  ctx: AccessContext,
  dbx: DB = defaultDb,
): Promise<{ show: boolean; steps: StartStep[]; done: number; total: number }> {
  assertPermission(ctx, "structure.manage");
  const org = ctx.organizationId;
  const x = schema.expenseEntries,
    c = schema.integrationConnections;
  const [o] = await dbx
    .select({
      isDemo: schema.organizations.isDemo,
      createdVia: schema.organizations.createdVia,
      dismissed: schema.organizations.onboardingDismissedAt,
    })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, org))
    .limit(1);
  if (!o || o.isDemo || o.createdVia !== "inscription" || o.dismissed)
    return { show: false, steps: [], done: 0, total: 0 };
  const e = schema.establishments;
  const today = parisDate(new Date());
  const [
    ests,
    employer,
    hours,
    employee,
    supplier,
    sales,
    recurringCharge,
    budget,
    members,
    pennylane,
    software,
    reports,
  ] = await Promise.all([
    dbx
      .select({
        id: e.id,
        siret: e.siret,
        ape: e.apeCode,
        idcc: e.idcc,
        address: e.addressLine,
        postalCode: e.postalCode,
      })
      .from(e)
      .where(eq(e.organizationId, org))
      .orderBy(e.createdAt),
    exists(
      dbx
        .select({ id: schema.companies.id })
        .from(schema.companies)
        .where(
          and(
            eq(schema.companies.organizationId, org),
            sql`coalesce(${schema.companies.hrSettings}->>'representativeName', '') <> ''`,
          ),
        )
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.reservationServices.id })
        .from(schema.reservationServices)
        .where(eq(schema.reservationServices.organizationId, org))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.organizationId, org))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.suppliers.id })
        .from(schema.suppliers)
        .where(eq(schema.suppliers.organizationId, org))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.salesImportBatches.id })
        .from(schema.salesImportBatches)
        .where(
          and(eq(schema.salesImportBatches.organizationId, org), eq(schema.salesImportBatches.status, "completed")),
        )
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: x.id })
        .from(x)
        .where(
          and(
            eq(x.organizationId, org),
            isNull(x.deletedAt),
            ne(x.recurrence, "none"),
            or(isNull(x.recurrenceUntil), gte(x.recurrenceUntil, today)),
          ),
        )
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.monthlyBudgets.id })
        .from(schema.monthlyBudgets)
        .where(eq(schema.monthlyBudgets.organizationId, org))
        .limit(1),
    ),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, org)),
    exists(
      dbx
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.organizationId, org), eq(c.provider, PENNYLANE_PROVIDER), isNotNull(c.secretEnc)))
        .limit(1),
    ),
    // « Vos logiciels » : au moins un connecteur dont le test réel a réussi (jamais une déclaration).
    exists(
      dbx
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.organizationId, org), eq(c.status, "connected")))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.reportSchedules.id })
        .from(schema.reportSchedules)
        .where(and(eq(schema.reportSchedules.organizationId, org), eq(schema.reportSchedules.active, true)))
        .limit(1),
    ),
  ]);
  const complete = (r: (typeof ests)[number]) =>
    establishmentIdentityMissing({
      siret: r.siret,
      apeCode: r.ape,
      idcc: r.idcc,
      addressLine: r.address,
      postalCode: r.postalCode,
    }).length === 0;
  const target = ests.find((r) => !complete(r)) ?? ests[0];
  const steps: StartStep[] = [
    {
      key: "logiciels",
      label: "Relier vos comptes : Pennylane, Google, caisse, banque, e-mail",
      hint: "Une fois reliés, ALTAIR remplit les modules tout seul. État réel de chaque compte et mode de secours en attendant l'accès.",
      href: "/connect/comptes",
      done: software,
      optional: true,
    },
    {
      key: "etablissement",
      label: "Fiche de l'établissement : SIRET, code APE, convention collective",
      hint: "Tapez seulement le SIRET dans « Comptes à relier » : adresse, APE et convention se remplissent depuis l'annuaire public.",
      href: target ? `/administration/etablissements/${target.id}` : "/administration",
      done: ests.length > 0 && ests.every(complete),
    },
    {
      key: "employeur",
      label: "Représentant légal et organismes sociaux",
      hint: "Mentions obligatoires des documents d'employeur.",
      href: "/equipe/employeur",
      done: employer,
    },
    {
      key: "horaires",
      label: "Horaires d'ouverture et services",
      hint: "Midi, soir : servent aux réservations.",
      href: "/reservations/horaires",
      done: hours,
    },
    {
      key: "salarie",
      label: "Premier salarié",
      hint: "Fiche salarié, contrat, planning.",
      href: "/equipe/nouveau",
      done: employee,
    },
    {
      key: "fournisseur",
      label: "Premier fournisseur",
      hint: "Pour saisir vos factures d'achat et vos commandes.",
      href: "/fournisseurs",
      done: supplier,
    },
    {
      key: "ventes",
      label: "Premier import des ventes",
      hint: "Fichier exporté de votre caisse (modèle fourni).",
      href: "/ventes",
      done: sales,
    },
    {
      key: "charges",
      label: "Charges fixes récurrentes",
      hint: "Loyer, énergie, assurances : saisis une fois (mois, trimestre ou année), répartis au prorata des jours.",
      href: "/finance/charges",
      done: recurringCharge,
    },
    {
      key: "budget",
      label: "Objectifs du mois (budget)",
      hint: "Chiffre d'affaires visé, coûts cibles.",
      href: "/finance/budget",
      done: budget,
    },
    {
      key: "rapports",
      label: "Rapport de gestion programmé",
      hint: "Envoi hebdomadaire ou mensuel par e-mail à vous ou à votre expert-comptable.",
      href: "/rapports",
      done: reports,
      optional: true,
    },
    {
      key: "equipe",
      label: "Inviter un collaborateur",
      hint: "Associé, directeur, comptable…",
      href: "/administration",
      done: (members[0]?.n ?? 0) > 1,
    },
    {
      key: "pennylane",
      label: "Relier Pennylane (facultatif)",
      hint: "Jeton « Lecture seule » : rien n'est écrit dans Pennylane.",
      href: "/banque/pennylane",
      done: pennylane,
      optional: true,
    },
    {
      key: "cashpad",
      label: "Relier la caisse Cashpad",
      hint: "Bientôt : accès à l'API de Cashpad pas encore obtenu. En attendant, importez vos ventes en fichier.",
      href: null,
      done: false,
      optional: true,
      soon: true,
    },
  ];
  const required = steps.filter((s) => !s.optional);
  return { show: true, steps, done: required.filter((s) => s.done).length, total: required.length };
}

/** Masque la liste pour toute l'organisation (choix de la direction, tracé dans l'audit). */
export async function dismissGettingStarted(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.organizations)
      .set({ onboardingDismissedAt: new Date() })
      .where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "organization.onboarding_dismiss",
      entityType: "organization",
      entityId: ctx.organizationId,
    });
  });
}
