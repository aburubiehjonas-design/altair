/**
 * Calendrier fiscal et social (v0.162) : échéances TVA, DSN et URSSAF, impôt sur les sociétés, CFE et comptes annuels,
 * seuils d'effectif (CSE, règlement intérieur…) et durées de conservation.
 * - Effectif calculé tout seul depuis Équipe (salariés sous contrat aujourd'hui, hors dirigeants et stagiaires).
 * - TVA : régime et jour saisis une fois dans Banque › Trésorerie ; exercice et impôt sur les sociétés : réglage par société.
 * - Règles à faire valider (src/lib/admin/calendar.ts) : une donnée absente est signalée, jamais inventée.
 */
import { and, eq, gte, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { buildDeadlines, thresholdStatus, type CalendarCompany } from "@/lib/admin/calendar";
import type { VatRegime } from "@/lib/bank/cash-rules";
import { listEstablishments } from "@/lib/services/account/structure";
import { writeAudit } from "@/lib/services/core/audit";
import { requireWholeCompany } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class CalendarError extends DomainError {}

/** Pas des salariés : ni paie, ni DSN. */
const NOT_EMPLOYED = ["dirigeant", "stage"];
/**
 * Salariés qui ne comptent pas dans les seuils (C. trav. L1111-3, lu le 27/12/2026 ; C02-254) : apprentis et contrats de
 * professionnalisation. Simplification à valider : l'effectif légal est une moyenne, au prorata des temps partiels et des CDD.
 */
const OUT_OF_THRESHOLDS = ["apprentissage", "professionnalisation"];

export interface Headcount {
  /** Salariés sous contrat, tous contrats de travail compris. */
  employed: number;
  /** Ceux qui comptent dans les seuils d'effectif (CSE, règlement intérieur, date de la DSN). */
  counted: number;
}

/** Salariés sous contrat à la date, par société. */
export async function headcountByCompany(
  ctx: AccessContext,
  today: string,
  dbx: DB = defaultDb,
): Promise<Map<string, Headcount>> {
  const e = schema.employees,
    c = schema.employeeContracts,
    est = schema.establishments;
  const rows = await dbx
    .select({
      companyId: est.companyId,
      employed: sql<number>`count(DISTINCT ${e.id})::int`,
      counted: sql<number>`(count(DISTINCT ${e.id}) filter (where ${notInArray(c.kind, OUT_OF_THRESHOLDS)}))::int`,
    })
    .from(e)
    .innerJoin(est, eq(est.id, e.establishmentId))
    .innerJoin(c, eq(c.employeeId, e.id))
    .where(
      and(
        eq(e.organizationId, ctx.organizationId),
        isNull(e.archivedAt),
        lte(c.startDate, today),
        or(isNull(c.endDate), gte(c.endDate, today)),
        notInArray(c.kind, NOT_EMPLOYED),
        ctx.establishmentIds
          ? inArray(
              e.establishmentId,
              ctx.establishmentIds.length ? [...ctx.establishmentIds] : ["00000000-0000-0000-0000-000000000000"],
            )
          : undefined,
      ),
    )
    .groupBy(est.companyId);
  return new Map(rows.map(({ companyId, ...n }) => [companyId, n]));
}

/** Sociétés visibles avec leurs établissements, leurs réglages de TVA et leur effectif. */
export async function calendarCompanies(
  ctx: AccessContext,
  today: string,
  dbx: DB = defaultDb,
): Promise<CalendarCompany[]> {
  assertPermission(ctx, "compliance.view");
  const ests = await listEstablishments(ctx, dbx);
  if (!ests.length) return [];
  const ts = schema.treasurySettings;
  const vat = new Map(
    (
      await dbx
        .select({ id: ts.establishmentId, regime: ts.vatRegime, day: ts.vatDueDay })
        .from(ts)
        .where(eq(ts.organizationId, ctx.organizationId))
    ).map((r) => [r.id, r]),
  );
  const companyIds = [...new Set(ests.map((r) => r.e.companyId))];
  const comps = await dbx
    .select({ id: schema.companies.id, name: schema.companies.legalName, settings: schema.companies.calendarSettings })
    .from(schema.companies)
    .where(and(eq(schema.companies.organizationId, ctx.organizationId), inArray(schema.companies.id, companyIds)));
  const heads = await headcountByCompany(ctx, today, dbx);
  return comps
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({
      id: c.id,
      name: c.name,
      settings: c.settings ?? null,
      headcount: heads.get(c.id)?.counted ?? 0,
      employed: heads.get(c.id)?.employed ?? 0,
      establishments: ests
        .filter((r) => r.e.companyId === c.id)
        .map((r) => ({
          id: r.e.id,
          name: r.e.name,
          vatRegime: (vat.get(r.e.id)?.regime ?? null) as VatRegime | null,
          vatDueDay: vat.get(r.e.id)?.day ?? null,
        })),
    }));
}

/** Échéances des `months` prochains mois à partir d'aujourd'hui, seuils d'effectif par société. */
export async function adminCalendar(ctx: AccessContext, today: string, months = 12, dbx: DB = defaultDb) {
  const companies = await calendarCompanies(ctx, today, dbx);
  const { deadlines, missing } = buildDeadlines(companies, today, addMonthsClamped(today, months));
  return { companies: companies.map((c) => ({ ...c, thresholds: thresholdStatus(c.headcount) })), deadlines, missing };
}

export const calendarSettingsSchema = z.object({
  companyId: z.string().uuid("Société invalide"),
  fiscalYearEndMonth: z
    .union([
      z.literal(""),
      z.coerce.number().int().min(1, "Mois de clôture entre 1 et 12").max(12, "Mois de clôture entre 1 et 12"),
    ])
    .transform((v) => (v === "" ? null : v)),
  corporateTax: z.enum(["oui", "non", ""]).transform((v) => (v === "" ? null : v === "oui")),
  dsnDay: z.enum(["5", "15", ""]).transform((v) => (v === "" ? null : (Number(v) as 5 | 15))),
});

/** Exercice, impôt et date de DSN d'une société : Réglages › Mes restaurants (C07-053). */
export async function saveCalendarSettings(
  ctx: AccessContext,
  input: z.input<typeof calendarSettingsSchema>,
  dbx: DB = defaultDb,
  /** Champs que la personne n'a pas touchés : ils gardent la valeur enregistrée entre-temps (C07-017). */
  untouched: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "compliance.manage");
  const d = calendarSettingsSchema.parse(input);
  const visible = new Set((await listEstablishments(ctx, dbx)).map((r) => r.e.companyId));
  if (!visible.has(d.companyId)) throw new CalendarError("Société introuvable.", { code: "introuvable" });
  await requireWholeCompany(ctx, d.companyId, dbx);
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select({ s: schema.companies.calendarSettings })
      .from(schema.companies)
      .where(and(eq(schema.companies.id, d.companyId), eq(schema.companies.organizationId, ctx.organizationId)))
      .for("no key update");
    const garde = <K extends "fiscalYearEndMonth" | "corporateTax" | "dsnDay">(k: K) =>
      untouched.has(k) ? (before?.s?.[k] ?? null) : d[k];
    const settings = {
      fiscalYearEndMonth: garde("fiscalYearEndMonth"),
      corporateTax: garde("corporateTax"),
      dsnDay: garde("dsnDay"),
    } as NonNullable<typeof schema.companies.$inferInsert.calendarSettings>;
    await tx
      .update(schema.companies)
      .set({ calendarSettings: settings })
      .where(and(eq(schema.companies.id, d.companyId), eq(schema.companies.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "calendar.settings",
      entityType: "company",
      entityId: d.companyId,
      before: before?.s ?? null,
      after: settings,
    });
  });
}
