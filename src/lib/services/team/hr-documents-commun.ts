/** Documents RH : fiche, employeur et contrats lus une fois, et saisies acceptées. Partagé par les fichiers `hr-documents-*`. */
import { secteurParDefaut } from "@/lib/team/secteur-mobilite";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { open as openSecret } from "@/lib/auth/secret-box";
import { D } from "@/lib/finance";
import { contractChains } from "@/lib/team/hr";
import { type ContractData, type Employer, type Person } from "@/lib/team/documents";
import { departmentOf } from "@/lib/structure/company-facts";
import { mentionsRestaurant } from "@/lib/team/mentions-restaurant";
import { TRAME_WEEKLY_HOURS } from "@/lib/team/contract-trames";
import { requireEstablishment } from "@/lib/services/core/scope";
import { trameForPosition } from "@/lib/services/team/contract-trames";
import { DomainError } from "@/lib/errors";

export class HrDocumentError extends DomainError {}
export const todayParis = (at = new Date()) => at.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;

/** Mentions employeur d'un établissement et de sa société, déjà lus. */
export function employerOf(
  establishment: typeof schema.establishments.$inferSelect,
  company: Pick<typeof schema.companies.$inferSelect, "legalName" | "legalForm" | "siren" | "hrSettings">,
): Employer {
  const h = company.hrSettings ?? {};
  const address =
    [establishment.addressLine, [establishment.postalCode, establishment.city].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ") || null;
  return {
    companyName: company.legalName,
    legalForm: company.legalForm,
    siren: company.siren,
    siret: establishment.siret,
    apeCode: establishment.apeCode,
    establishmentName: establishment.name,
    address,
    city: establishment.city,
    representativeName: h.representativeName ?? null,
    representativeTitle: h.representativeTitle ?? null,
    representativeCivility: h.representativeCivility ?? null,
    rcsCity: h.rcsCity ?? null,
    mobilityDefault: secteurParDefaut(departmentOf(establishment.postalCode ?? null), establishment.city),
    // C07-110 : URSSAF, santé au travail, secteur et caméras sont ceux du restaurant (URSSAF déduite de l'adresse à défaut).
    ...mentionsRestaurant(h, establishment),
    pensionFund: h.pensionFund ?? null,
    healthInsurer: h.healthInsurer ?? null,
    welfareFund: h.welfareFund ?? null,
  };
}

export async function getEmployer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  return loadEmployer(ctx, establishmentId, dbx);
}

export async function loadEmployer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ e: schema.establishments, c: schema.companies })
    .from(schema.establishments)
    .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  if (!r) throw new HrDocumentError("Établissement introuvable.", { code: "introuvable" });
  return { employer: employerOf(r.e, r.c), establishment: r.e, company: r.c };
}

export async function load(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new HrDocumentError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new HrDocumentError("Salarié introuvable.", { code: "introuvable" });
  const { employer, company } = await loadEmployer(ctx, e.establishmentId, dbx);
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, e.id));
  const person: Person = {
    gender: e.gender,
    firstName: e.firstName,
    lastName: e.lastName,
    birthName: e.birthName,
    birthDate: e.birthDate,
    birthPlace: e.birthPlace,
    birthCountry: e.birthCountry,
    nationality: e.nationality,
    address: [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    workPermitType: e.workPermitType,
    workPermitNumber: e.workPermitNumber,
    workPermitExpiry: e.workPermitExpiry,
  };
  return { e, employer, companyId: company.id, person, contracts, chains: contractChains(contracts) };
}

/** NIR en clair pour les documents contractuels (jamais affiché ailleurs sans team.sensitive). */
export function withNir(person: Person, enc: string | null): Person {
  if (!enc) return person;
  try {
    return {
      ...person,
      socialSecurity: openSecret(enc).replace(
        /^(\d)(\d{2})(\d{2})(\w{2})(\d{3})(\d{3})(\d{2})$/,
        "$1 $2 $3 $4 $5 $6 $7",
      ),
    };
  } catch {
    return person;
  }
}

export type LoadedEmployee = Awaited<ReturnType<typeof load>>;

/**
 * Trame applicable à un contrat (v0.656) : CDI d'un poste de la liste, à 35, 39 ou 42 h, dont l'établissement du salarié
 * a déposé la trame. Les trames ne sont plus partagées (demande de Jonas du 20/12) : sans trame, modèle ALTAIR.
 */
export async function trameFor(c: ContractData, dbx: DB, organizationId: string, establishmentId: string) {
  if (c.kind !== "cdi" || !c.weeklyHours || !TRAME_WEEKLY_HOURS.some((h) => new D(h).eq(new D(c.weeklyHours!))))
    return null;
  return trameForPosition(organizationId, establishmentId, c.position, dbx);
}

/** L1221-21 : la période d'essai se renouvelle une fois. */
export const RENEWED_ONCE = "La période d'essai a déjà été renouvelée : elle ne se renouvelle qu'une fois.";

/** Pas d'attestation d'emploi avant le premier jour : elle affirmerait un emploi qui n'a pas commencé. */
export const notStarted = (startDate: string, today: string) =>
  startDate > today
    ? `Le contrat commence le ${startDate.split("-").reverse().join("/")} : attestation possible à partir de cette date.`
    : null;

export const toData = (c: typeof schema.employeeContracts.$inferSelect): ContractData => c;

/** Saisies des documents qui en demandent (avertissement, fin d'essai, acompte) et durée de vacation d'un extra. */
export interface DocOptions {
  warningKind?: string;
  rank?: string;
  date?: string;
  detail?: string;
  endDate?: string;
  amount?: string;
  month?: string;
  vacationHours?: string;
  /** Reçu pour solde de tout compte : montants bruts repris du dernier bulletin (facultatifs : sans montant, le reçu reste un projet). */
  stc_salaire?: string;
  stc_conges?: string;
  stc_fin_contrat?: string;
  stc_rupture?: string;
  stc_autres?: string;
  /** v0.286 : emplacement de la signature et du tampon glissés à l'écran (décalages en points PDF), tampon retiré (« 1 »). */
  sigDx?: string;
  sigDy?: string;
  stampDx?: string;
  stampDy?: string;
  noStamp?: string;
}
/** Clés des saisies acceptées par les formulaires et la route de génération. */
export const DOC_OPTION_KEYS = [
  "warningKind",
  "rank",
  "date",
  "detail",
  "endDate",
  "amount",
  "month",
  "vacationHours",
  "stc_salaire",
  "stc_conges",
  "stc_fin_contrat",
  "stc_rupture",
  "stc_autres",
  "sigDx",
  "sigDy",
  "stampDx",
  "stampDy",
  "noStamp",
] as const;
export const parseAmount = (raw: string | undefined, label: string): D | null => {
  const v = typedNumber(raw ?? "");
  if (!v) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) throw new HrDocumentError(`Montant invalide : ${label}.`);
  return new D(v);
};
