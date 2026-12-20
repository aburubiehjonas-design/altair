/**
 * Configuration guidée (cahier des charges §20, page /configuration).
 * Les 20 étapes du cahier, plus le type d'établissement et les horaires, regroupées en 5 phases.
 * Chaque étape est cochée d'après les données réellement saisies (jamais une déclaration), sauf « pas concerné »,
 * choix explicite de la direction tracé dans l'audit et réversible.
 * Une étape dont l'accès externe n'existe pas encore (Cashpad, réseaux sociaux, WhatsApp) est « en attente d'accès »,
 * une étape réglementaire non validée par un professionnel est « en attente de validation » : jamais cochée, jamais comptée.
 */
import { and, eq, gte, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { saveService, listServices } from "@/lib/services/reservations/reservations";
import { establishmentIdentityMissing, isValidSiret } from "@/lib/structure/identifiers";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane";
import { MAIL_PROVIDER } from "@/lib/services/core/mail";
import { ESTABLISHMENT_KINDS } from "@/lib/compliance/rules";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";

export class SetupGuideError extends DomainError {}

export type GuideStatus = "done" | "skipped" | "todo" | "awaiting_api" | "awaiting_validation";
export type GuidePhaseKey = "structure" | "activite" | "logiciels" | "donnees" | "pilotage";
export type GuideStep = {
  key: string;
  /** Numéro de l'étape dans le cahier des charges (§20), null pour une étape ajoutée (type, horaires, employeur). */
  spec: number | null;
  phase: GuidePhaseKey;
  label: string;
  hint: string;
  href: string | null;
  status: GuideStatus;
  /** Facultative : ne compte pas dans la progression tant qu'elle n'est pas faite. */
  optional: boolean;
  /** La direction peut la déclarer « pas concerné ». */
  skippable: boolean;
  /** Informations manquantes, en clair (ex. « Bistrot : SIRET »). */
  missing: string[];
};
export type SetupGuide = {
  phases: { key: GuidePhaseKey; label: string; steps: GuideStep[] }[];
  steps: GuideStep[];
  done: number;
  total: number;
  percent: number;
  next: GuideStep | null;
  establishments: { id: string; name: string; kind: string; hasHours: boolean }[];
};

export const PHASES: { key: GuidePhaseKey; label: string }[] = [
  { key: "structure", label: "Votre société et vos établissements" },
  { key: "activite", label: "Votre activité" },
  { key: "donnees", label: "Équipe, carte et fournisseurs" },
  { key: "logiciels", label: "Vos logiciels" },
  { key: "pilotage", label: "Finances et pilotage" },
];

/** Étapes que la direction peut déclarer « pas concerné » (ex. aucun salarié, pas de Pennylane). */
export const SKIPPABLE_STEPS = [
  "salaries",
  "fournisseurs",
  "carte",
  "pennylane",
  "banque",
  "gmail",
  "documents",
  "rapports",
  "collaborateurs",
] as const;
const SKIPPABLE = new Set<string>(SKIPPABLE_STEPS);

export const KIND_LABEL: Record<(typeof ESTABLISHMENT_KINDS)[number], string> = {
  restaurant: "Restaurant",
  brasserie: "Brasserie",
  cafe: "Café",
  bar: "Bar",
  autre: "Autre",
};

const exists = async (q: Promise<unknown[]>) => (await q).length > 0;

/** État de la configuration de l'organisation, calculé sur les données réelles. */
export async function setupGuide(ctx: AccessContext, dbx: DB = defaultDb): Promise<SetupGuide> {
  assertPermission(ctx, "structure.manage");
  const org = ctx.organizationId;
  const e = schema.establishments,
    c = schema.integrationConnections,
    x = schema.expenseEntries;
  const today = parisDate(new Date());
  const [orgRow] = await dbx
    .select({ skipped: schema.organizations.onboardingSkipped })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, org))
    .limit(1);
  const skipped = new Set(orgRow?.skipped ?? []);
  const [
    companies,
    ests,
    hoursRows,
    employer,
    employee,
    menu,
    supplier,
    sales,
    pennylane,
    bank,
    gmail,
    charges,
    docs,
    budget,
    reports,
    members,
  ] = await Promise.all([
    dbx.select({ id: schema.companies.id }).from(schema.companies).where(eq(schema.companies.organizationId, org)),
    dbx
      .select({
        id: e.id,
        name: e.name,
        kind: e.kind,
        siret: e.siret,
        ape: e.apeCode,
        idcc: e.idcc,
        address: e.addressLine,
        postalCode: e.postalCode,
      })
      .from(e)
      .where(eq(e.organizationId, org))
      .orderBy(e.createdAt),
    dbx
      .selectDistinct({ id: schema.reservationServices.establishmentId })
      .from(schema.reservationServices)
      .where(and(eq(schema.reservationServices.organizationId, org), eq(schema.reservationServices.active, true))),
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
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, org), isNull(schema.employees.archivedAt)))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.recipes.id })
        .from(schema.recipes)
        .where(
          and(
            eq(schema.recipes.organizationId, org),
            isNull(schema.recipes.archivedAt),
            isNotNull(schema.recipes.sellingPriceTtc),
          ),
        )
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.suppliers.id })
        .from(schema.suppliers)
        .where(and(eq(schema.suppliers.organizationId, org), isNull(schema.suppliers.archivedAt)))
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
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.organizationId, org), eq(c.provider, PENNYLANE_PROVIDER), isNotNull(c.secretEnc)))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.bankImports.id })
        .from(schema.bankImports)
        .where(eq(schema.bankImports.organizationId, org))
        .limit(1),
    ),
    // Gmail : seulement une connexion dont le test réel a réussi.
    exists(
      dbx
        .select({ id: c.id })
        .from(c)
        .where(and(eq(c.organizationId, org), eq(c.provider, MAIL_PROVIDER), eq(c.status, "connected")))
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
        .select({ id: schema.businessDocuments.id })
        .from(schema.businessDocuments)
        .where(and(eq(schema.businessDocuments.organizationId, org), isNull(schema.businessDocuments.archivedAt)))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.monthlyBudgets.id })
        .from(schema.monthlyBudgets)
        .where(eq(schema.monthlyBudgets.organizationId, org))
        .limit(1),
    ),
    exists(
      dbx
        .select({ id: schema.reportSchedules.id })
        .from(schema.reportSchedules)
        .where(and(eq(schema.reportSchedules.organizationId, org), eq(schema.reportSchedules.active, true)))
        .limit(1),
    ),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, org)),
  ]);
  const withHours = new Set(hoursRows.map((r) => r.id));
  const firstEst = ests[0];
  const estHref = (id?: string) => (id ? `/administration/etablissements/${id}` : "/administration");
  const lacking = (pred: (r: (typeof ests)[number]) => string | null) =>
    ests
      .map((r) => {
        const m = pred(r);
        return m ? `${r.name} : ${m}` : null;
      })
      .filter((v): v is string => !!v);
  const missingSiret = lacking((r) =>
    !r.siret ? "SIRET manquant" : !isValidSiret(r.siret) ? "SIRET invalide (clé de contrôle)" : null,
  );
  const missingApe = lacking((r) => (r.ape ? null : "code APE manquant"));
  const missingIdcc = lacking((r) => (r.idcc ? null : "convention collective (IDCC) manquante"));
  const missingAddress = lacking((r) => (r.address && r.postalCode ? null : "adresse manquante"));
  const missingHours = lacking((r) => (withHours.has(r.id) ? null : "aucun horaire de service"));
  const firstIncomplete =
    ests.find(
      (r) =>
        establishmentIdentityMissing({
          siret: r.siret,
          apeCode: r.ape,
          idcc: r.idcc,
          addressLine: r.address,
          postalCode: r.postalCode,
        }).length > 0,
    ) ?? firstEst;
  const doneIf = (v: boolean): GuideStatus => (v ? "done" : "todo");

  const raw: Omit<GuideStep, "skippable">[] = [
    {
      key: "societe",
      spec: 1,
      phase: "structure",
      label: "Créer sa société",
      hint: "Raison sociale de la société qui exploite le restaurant.",
      href: "/administration",
      status: doneIf(companies.length > 0),
      optional: false,
      missing: companies.length ? [] : ["Aucune société"],
    },
    {
      key: "etablissement",
      spec: 2,
      phase: "structure",
      label: "Ajouter son établissement et son adresse",
      hint: "Un compte peut gérer plusieurs établissements.",
      href: firstEst ? estHref(firstIncomplete?.id) : "/administration",
      status: doneIf(ests.length > 0 && missingAddress.length === 0),
      optional: false,
      missing: ests.length ? missingAddress : ["Aucun établissement"],
    },
    {
      key: "siret",
      spec: 3,
      phase: "structure",
      label: "Renseigner son SIRET",
      hint: "14 chiffres, contrôlés par la clé de Luhn. Repris sur les contrats et les devis.",
      href: estHref(ests.find((r) => !r.siret || !isValidSiret(r.siret))?.id ?? firstEst?.id),
      status: doneIf(ests.length > 0 && missingSiret.length === 0),
      optional: false,
      missing: missingSiret,
    },
    {
      key: "activite",
      spec: 4,
      phase: "structure",
      label: "Identifier son activité (code APE)",
      hint: "Format NN.NNL, ex. 56.10A pour la restauration traditionnelle. Figure sur votre avis de situation INSEE.",
      href: estHref(ests.find((r) => !r.ape)?.id ?? firstEst?.id),
      status: doneIf(ests.length > 0 && missingApe.length === 0),
      optional: false,
      missing: missingApe,
    },
    {
      key: "convention",
      spec: 5,
      phase: "structure",
      label: "Identifier sa convention collective",
      hint: "Numéro IDCC à 4 chiffres (ex. 1979 pour les hôtels, cafés, restaurants), à confirmer avec votre expert-comptable.",
      href: estHref(ests.find((r) => !r.idcc)?.id ?? firstEst?.id),
      status: doneIf(ests.length > 0 && missingIdcc.length === 0),
      optional: false,
      missing: missingIdcc,
    },
    {
      key: "employeur",
      spec: null,
      phase: "structure",
      label: "Représentant légal et organismes sociaux",
      hint: "Mentions obligatoires des documents d'employeur.",
      href: "/equipe/employeur",
      status: doneIf(employer),
      optional: false,
      missing: employer ? [] : ["Nom du représentant légal"],
    },

    {
      key: "horaires",
      spec: null,
      phase: "activite",
      label: "Type d'établissement et horaires d'ouverture",
      hint: "Restaurant, brasserie, café, bar ; jours d'ouverture, service du midi et du soir : servent aux réservations, au planning et aux prévisions. Réglage express ci-dessus.",
      href: "/reservations/horaires",
      status: doneIf(ests.length > 0 && missingHours.length === 0),
      optional: false,
      missing: missingHours,
    },

    {
      key: "salaries",
      spec: 12,
      phase: "donnees",
      label: "Importer ses salariés",
      hint: "Fichier exporté de votre logiciel de paie ou d'un tableur (aperçu, doublons écartés), ou saisie une par une.",
      href: "/configuration/salaries",
      status: doneIf(employee),
      optional: false,
      missing: [],
    },
    {
      key: "carte",
      spec: 13,
      phase: "donnees",
      label: "Importer sa carte",
      hint: "Reprise automatique des produits vendus dans vos fichiers de caisse, au dernier prix TTC, reliés aux ventes.",
      href: "/configuration/carte",
      status: doneIf(menu),
      optional: false,
      missing: [],
    },
    {
      key: "fournisseurs",
      spec: 14,
      phase: "donnees",
      label: "Importer ses fournisseurs",
      hint: "Reprise automatique depuis les factures Pennylane, ou depuis un fichier (aperçu, doublons écartés).",
      href: "/configuration/fournisseurs",
      status: doneIf(supplier),
      optional: false,
      missing: [],
    },

    {
      key: "cashpad",
      spec: 6,
      phase: "logiciels",
      label: "Connecter Cashpad",
      hint: "Accès à l'API de Cashpad pas encore obtenu : en attendant, importez le fichier des ventes de votre caisse.",
      href: "/ventes",
      status: "awaiting_api",
      optional: true,
      missing: [],
    },
    {
      key: "ventes",
      spec: null,
      phase: "logiciels",
      label: "Premier import des ventes",
      hint: "Fichier exporté de votre caisse (modèle fourni) : alimente le chiffre d'affaires et les ratios.",
      href: "/ventes",
      status: doneIf(sales),
      optional: false,
      missing: [],
    },
    {
      key: "pennylane",
      spec: 7,
      phase: "logiciels",
      label: "Connecter Pennylane",
      hint: "Jeton « Lecture seule » : rien n'est écrit dans Pennylane.",
      href: "/banque/pennylane",
      status: doneIf(pennylane),
      optional: true,
      missing: [],
    },
    {
      key: "banque",
      spec: 8,
      phase: "logiciels",
      label: "Connecter ses comptes bancaires",
      hint: "Import d'un relevé CSV ou OFX (la connexion bancaire directe n'est pas encore disponible).",
      href: "/banque",
      status: doneIf(bank),
      optional: true,
      missing: [],
    },
    {
      key: "reseaux",
      spec: 9,
      phase: "logiciels",
      label: "Connecter ses réseaux sociaux",
      hint: "En attente des accès Meta et Google : rien à faire pour l'instant.",
      href: null,
      status: "awaiting_api",
      optional: true,
      missing: [],
    },
    {
      key: "gmail",
      spec: 10,
      phase: "logiciels",
      label: "Connecter Gmail",
      hint: "Envoi des devis, rapports et confirmations depuis votre adresse.",
      href: "/connect",
      status: doneIf(gmail),
      optional: true,
      missing: [],
    },
    {
      key: "whatsapp",
      spec: 11,
      phase: "logiciels",
      label: "Configurer WhatsApp",
      hint: "En attente de l'accès WhatsApp Business (Meta) : rien à faire pour l'instant.",
      href: null,
      status: "awaiting_api",
      optional: true,
      missing: [],
    },

    {
      key: "charges",
      spec: 15,
      phase: "pilotage",
      label: "Renseigner ses charges fixes",
      hint: "Loyer, énergie, assurances : saisis une fois (mois, trimestre ou année), répartis au prorata des jours.",
      href: "/finance/charges",
      status: doneIf(charges),
      optional: false,
      missing: [],
    },
    {
      key: "documents",
      spec: 16,
      phase: "pilotage",
      label: "Importer ses documents administratifs",
      hint: "Bail, assurances, licence, Kbis : avec leur date d'échéance pour être prévenu.",
      href: "/documents",
      status: doneIf(docs),
      optional: false,
      missing: [],
    },
    {
      key: "obligations",
      spec: 17,
      phase: "pilotage",
      label: "Déterminer ses obligations réglementaires",
      hint: "Le référentiel doit d'abord être validé par un professionnel : ALTAIR n'invente aucune obligation.",
      href: "/conformite",
      status: "awaiting_validation",
      optional: true,
      missing: [],
    },
    {
      key: "objectifs",
      spec: 18,
      phase: "pilotage",
      label: "Définir ses objectifs financiers",
      hint: "Chiffre d'affaires visé et coûts cibles du mois.",
      href: "/finance/budget",
      status: doneIf(budget),
      optional: false,
      missing: [],
    },
    {
      key: "rapports",
      spec: 19,
      phase: "pilotage",
      label: "Configurer ses rapports automatiques",
      hint: "Envoi hebdomadaire ou mensuel par e-mail, à vous ou à votre expert-comptable.",
      href: "/rapports",
      status: doneIf(reports),
      optional: true,
      missing: [],
    },
    {
      key: "collaborateurs",
      spec: 20,
      phase: "pilotage",
      label: "Inviter ses collaborateurs",
      hint: "Associé, directeur, comptable, chef… chacun avec son rôle.",
      href: "/administration",
      status: doneIf((members[0]?.n ?? 0) > 1),
      optional: false,
      missing: [],
    },
  ];
  const steps: GuideStep[] = raw.map((s) => {
    const skippable = SKIPPABLE.has(s.key);
    return { ...s, skippable, status: s.status === "todo" && skippable && skipped.has(s.key) ? "skipped" : s.status };
  });
  const counted = steps.filter(
    (s) =>
      (!s.optional && s.status !== "awaiting_api" && s.status !== "awaiting_validation") ||
      s.status === "done" ||
      s.status === "skipped",
  );
  const done = counted.filter((s) => s.status === "done" || s.status === "skipped").length;
  const total = counted.length;
  const next = steps.find((s) => s.status === "todo" && !s.optional) ?? steps.find((s) => s.status === "todo") ?? null;
  return {
    phases: PHASES.map((p) => ({ ...p, steps: steps.filter((s) => s.phase === p.key) })),
    steps,
    done,
    total,
    percent: total ? Math.floor((done * 100) / total) : 0,
    next,
    establishments: ests.map((r) => ({ id: r.id, name: r.name, kind: r.kind, hasHours: withHours.has(r.id) })),
  };
}

/** Déclare une étape « pas concerné » (ou annule ce choix). Seules les étapes de SKIPPABLE_STEPS le permettent. */
export async function setStepSkipped(ctx: AccessContext, key: string, skip: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "structure.manage");
  if (!SKIPPABLE.has(key)) throw new SetupGuideError("Cette étape ne peut pas être déclarée « pas concerné ».");
  await dbx.transaction(async (tx) => {
    const [o] = await tx
      .select({ skipped: schema.organizations.onboardingSkipped })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId))
      .for("update");
    const before = o?.skipped ?? [];
    const after = skip ? [...new Set([...before, key])].sort() : before.filter((k) => k !== key);
    await tx
      .update(schema.organizations)
      .set({ onboardingSkipped: after })
      .where(eq(schema.organizations.id, ctx.organizationId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: skip ? "onboarding.step_skip" : "onboarding.step_unskip",
      entityType: "organization",
      entityId: ctx.organizationId,
      before,
      after,
    });
  });
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure au format HH:MM");
export const quickSetupSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    kind: z.enum(ESTABLISHMENT_KINDS, { message: "Type d'établissement invalide" }),
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).default([]),
    lunch: z.boolean().default(false),
    lunchFrom: hhmm.default("12:00"),
    lunchTo: hhmm.default("14:00"),
    dinner: z.boolean().default(false),
    dinnerFrom: hhmm.default("19:00"),
    dinnerTo: hhmm.default("22:00"),
  })
  .refine((v) => !v.lunch || v.lunchFrom <= v.lunchTo, {
    message: "Midi : la dernière arrivée doit suivre la première.",
    path: ["lunchTo"],
  })
  .refine((v) => !v.dinner || v.dinnerFrom <= v.dinnerTo, {
    message: "Soir : la dernière arrivée doit suivre la première.",
    path: ["dinnerTo"],
  })
  .refine((v) => !(v.lunch || v.dinner) || v.weekdays.length > 0, {
    message: "Choisissez au moins un jour d'ouverture.",
    path: ["weekdays"],
  });

/**
 * Réglage express d'un établissement : type, et horaires du midi et du soir s'il n'en a encore aucun.
 * Les horaires existants ne sont jamais remplacés ici (ils se modifient dans Réservations > Horaires).
 */
export async function quickSetupEstablishment(
  ctx: AccessContext,
  input: z.input<typeof quickSetupSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "structure.manage");
  const d = quickSetupSchema.parse(input);
  const before = await requireEstablishment(ctx, d.establishmentId, dbx);
  const wantsHours = d.lunch || d.dinner;
  if (wantsHours && !hasPermission(ctx, "reservations.settings"))
    throw new SetupGuideError("Votre rôle ne permet pas de régler les horaires.");
  const existing = wantsHours ? await listServices(ctx, d.establishmentId, dbx) : [];
  if (wantsHours && existing.length)
    throw new SetupGuideError("Cet établissement a déjà des horaires : modifiez-les dans Réservations > Horaires.");
  return dbx.transaction(async (tx) => {
    if (before.kind !== d.kind) {
      await tx
        .update(schema.establishments)
        .set({ kind: d.kind })
        .where(
          and(eq(schema.establishments.id, before.id), eq(schema.establishments.organizationId, ctx.organizationId)),
        );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "establishment.update",
        entityType: "establishment",
        entityId: before.id,
        before: { kind: before.kind },
        after: { kind: d.kind },
      });
    }
    const created: string[] = [];
    if (d.lunch) {
      await saveService(
        ctx,
        null,
        {
          establishmentId: before.id,
          name: "Midi",
          weekdays: d.weekdays,
          firstTime: d.lunchFrom,
          lastTime: d.lunchTo,
          slotMinutes: 30,
          durationMinutes: 90,
        },
        tx,
      );
      created.push("Midi");
    }
    if (d.dinner) {
      await saveService(
        ctx,
        null,
        {
          establishmentId: before.id,
          name: "Soir",
          weekdays: d.weekdays,
          firstTime: d.dinnerFrom,
          lastTime: d.dinnerTo,
          slotMinutes: 30,
          durationMinutes: 120,
        },
        tx,
      );
      created.push("Soir");
    }
    return { kindChanged: before.kind !== d.kind, created };
  });
}
