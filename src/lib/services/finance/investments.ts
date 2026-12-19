/**
 * Investissements (module « Investissements ») : simulations de rachat et de projets financés par emprunt.
 * Rattachées à l'organisation (un rachat n'a pas encore d'établissement) ou à un établissement existant.
 * Droits : `investments.view` (direction, comptable, lecture seule) et `investments.manage` (direction).
 * Aucun chiffre ici n'est comptable : ce sont des hypothèses saisies et leurs conséquences calculées.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { SCENARIO_KINDS, SCENARIO_STATUSES, simulate, type ScenarioInput } from "@/lib/investments/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class ScenarioError extends DomainError {}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const codes = <T extends readonly { code: string }[]>(list: T) =>
  list.map((x) => x.code) as [T[number]["code"], ...T[number]["code"][]];
const clean = (v: unknown) =>
  typeof v === "string" ? v.replace(/[\s  €]/g, "").replace(",", ".") : v == null ? "" : String(v);
/** Montant en euros saisi à la française (« 250 000 », « 1 250,50 »). */
const euros = (label: string, opts: { signed?: boolean; optional?: boolean } = {}) =>
  z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform(clean)
    .transform((v) => (v === "" && !opts.optional ? "0" : v))
    .refine(
      (v) => v === "" || new RegExp(`^${opts.signed ? "-?" : ""}\\d{1,10}(\\.\\d{1,2})?$`).test(v),
      `${label} : montant invalide (ex. 250 000 ou 1 250,50)`,
    )
    .transform((v) => (v === "" ? null : v));
const amount = (label: string) =>
  z
    .union([z.string(), z.number(), z.null(), z.undefined()])
    .transform(clean)
    .transform((v) => v || "0")
    .refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v), `${label} : montant invalide (ex. 250 000 ou 1 250,50)`);

export const scenarioSchema = z.object({
  name: z.string().trim().min(2, "Nom de la simulation obligatoire").max(120),
  kind: z.enum(codes(SCENARIO_KINDS), { message: "Type de projet invalide" }),
  establishmentId: z
    .string()
    .uuid()
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => v || null),
  price: amount("Prix d'achat"),
  fees: amount("Frais"),
  works: amount("Travaux"),
  workingCapital: amount("Stock et trésorerie de départ"),
  equity: amount("Apport"),
  loanRatePct: z
    .union([z.string(), z.number()])
    .transform(clean)
    .refine((v) => /^\d{1,2}(\.\d{1,3})?$/.test(v) && Number(v) <= 20, "Taux invalide (entre 0 et 20 %)"),
  loanYears: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v))
    .refine((v) => Number.isInteger(v) && v >= 1 && v <= 30, "Durée invalide (1 à 30 ans)"),
  revenueHt: euros("Chiffre d'affaires", { optional: true }),
  ebe: euros("EBE", { optional: true, signed: true }),
  adjustments: euros("Retraitements", { signed: true }).transform((v) => v ?? "0"),
  ownerPay: amount("Rémunération du dirigeant"),
  maintenanceCapex: amount("Renouvellement annuel"),
  notes: z
    .string()
    .trim()
    .max(4000)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type ScenarioFormInput = z.input<typeof scenarioSchema>;
type Row = typeof schema.investmentScenarios.$inferSelect;

export const toInput = (r: Row): ScenarioInput => ({
  price: r.price,
  fees: r.fees,
  works: r.works,
  workingCapital: r.workingCapital,
  equity: r.equity,
  loanRatePct: r.loanRatePct,
  loanYears: r.loanYears,
  revenueHt: r.revenueHt,
  ebe: r.ebe,
  adjustments: r.adjustments,
  ownerPay: r.ownerPay,
  maintenanceCapex: r.maintenanceCapex,
});

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ScenarioError("Simulation introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.investmentScenarios)
    .where(
      and(eq(schema.investmentScenarios.id, id), eq(schema.investmentScenarios.organizationId, ctx.organizationId)),
    );
  if (!r) throw new ScenarioError("Simulation introuvable.", { code: "introuvable" });
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function createScenario(ctx: AccessContext, input: ScenarioFormInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.manage");
  const v = scenarioSchema.parse(input);
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(schema.investmentScenarios)
      .values({ organizationId: ctx.organizationId, ...v, createdBy: ctx.userId, updatedBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "investment.create",
      entityType: "investment_scenario",
      entityId: r!.id,
      after: r,
    });
    return r!;
  });
}

export async function updateScenario(ctx: AccessContext, id: string, input: ScenarioFormInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.manage");
  const before = await load(ctx, id, dbx);
  const v = scenarioSchema.parse(input);
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .update(schema.investmentScenarios)
      .set({ ...v, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(schema.investmentScenarios.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "investment.update",
      entityType: "investment_scenario",
      entityId: id,
      before,
      after: r,
    });
    return r!;
  });
}

/** Copie pour comparer une variante (autre prix, autre apport, autre durée…). */
export async function duplicateScenario(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.manage");
  const s = await load(ctx, id, dbx);
  const { id: _id, createdAt: _c, updatedAt: _u, createdBy: _b, updatedBy: _ub, status: _s, ...rest } = s;
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .insert(schema.investmentScenarios)
      .values({ ...rest, name: `${s.name} (variante)`.slice(0, 120), createdBy: ctx.userId, updatedBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "investment.duplicate",
      entityType: "investment_scenario",
      entityId: r!.id,
      after: { from: id },
    });
    return r!;
  });
}

export async function setScenarioStatus(ctx: AccessContext, id: string, status: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.manage");
  const s = await load(ctx, id, dbx);
  if (!SCENARIO_STATUSES.some((x) => x.code === status)) throw new ScenarioError("Statut invalide.");
  if (s.status === status) return s;
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .update(schema.investmentScenarios)
      .set({ status, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(schema.investmentScenarios.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "investment.status",
      entityType: "investment_scenario",
      entityId: id,
      before: { status: s.status },
      after: { status },
    });
    return r!;
  });
}

/** Simulations visibles (celles d'un établissement hors périmètre sont masquées), avec leurs indicateurs. */
export async function listScenarios(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.view");
  const rows = await dbx
    .select({ s: schema.investmentScenarios, est: schema.establishments.name })
    .from(schema.investmentScenarios)
    .leftJoin(schema.establishments, eq(schema.establishments.id, schema.investmentScenarios.establishmentId))
    .where(eq(schema.investmentScenarios.organizationId, ctx.organizationId))
    .orderBy(desc(schema.investmentScenarios.updatedAt));
  return rows
    .filter((r) => !r.s.establishmentId || canAccessEstablishment(ctx, r.s.establishmentId))
    .map((r) => ({ ...r.s, establishmentName: r.est, sim: simulate(toInput(r.s)) }));
}

export async function getScenario(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "investments.view");
  const s = await load(ctx, id, dbx);
  const [est] = s.establishmentId
    ? await dbx
        .select({ name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.id, s.establishmentId))
    : [];
  return { scenario: s, establishmentName: est?.name ?? null, sim: simulate(toInput(s)) };
}

/** Les 12 derniers mois complets avant `today` (AAAA-MM-JJ) : du 1er du mois M-12 au dernier jour du mois M-1. */
export function last12Months(today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4)),
    m = Number(today.slice(5, 7));
  const start = new Date(Date.UTC(y, m - 13, 1));
  const end = new Date(Date.UTC(y, m - 1, 0));
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export interface EstablishmentBaseline {
  revenueHt: string | null;
  result: string | null;
  status: string;
  from: string;
  to: string;
}

/**
 * Chiffres des 12 derniers mois d'un établissement suivi dans ALTAIR, pour préremplir une simulation (extension, travaux).
 * Réservé à qui voit la finance ; le résultat est une estimation de gestion (ventes importées moins charges saisies), jamais un EBE comptable.
 */
export async function establishmentBaselines(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<Record<string, EstablishmentBaseline>> {
  assertPermission(ctx, "investments.manage");
  if (!hasPermission(ctx, "finance.view")) return {};
  const period = last12Months(today);
  const out: Record<string, EstablishmentBaseline> = {};
  for (const id of establishmentIds) {
    if (!canAccessEstablishment(ctx, id)) continue;
    const r = await getOperatingResult(ctx, [id], period, dbx);
    out[id] = {
      revenueHt: r.revenueHt.value,
      result: r.operatingResult.value,
      status: r.operatingResult.status,
      ...period,
    };
  }
  return out;
}
