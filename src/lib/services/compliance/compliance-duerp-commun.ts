import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext, PermissionDeniedError } from "@/lib/auth/permissions";
import { isHazard, ACTION_STATUSES } from "@/lib/compliance/duerp";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { isCalendarDay } from "@/lib/format/date-heure";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

export const U = schema.duerpUnits,
  R = schema.duerpRisks,
  V = schema.duerpVersions;
export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Enregistrer sans rien changer ne modifie pas le document : la version publiée reste à jour (C06-099). */
export const unchanged = <T extends object>(row: T, v: Partial<T>) =>
  (Object.keys(v) as (keyof T)[]).every((k) => row[k] === v[k]);
export const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

const text = (max: number, label: string) => z.string().trim().max(max, `${label} : ${max} caractères au maximum`);
const optText = (max: number, label: string) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v ?? "").trim() || null)
    .refine((v) => v === null || v.length <= max, `${label} : ${max} caractères au maximum`);
const level = (label: string) =>
  z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 4), `${label} : de 1 à 4`);

export const unitSchema = z.object({
  name: text(80, "Nom").min(1, "Nom de l'unité obligatoire"),
  description: optText(300, "Description"),
  headcount: z
    .union([z.number(), z.string(), z.null()])
    .optional()
    .transform((v) => (v === undefined || v === null || v === "" ? null : Number(v)))
    .refine(
      (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 100000),
      "Personnes exposées : nombre entier positif",
    ),
});
export const riskSchema = z
  .object({
    hazard: z.string().refine(isHazard, "Famille de danger inconnue"),
    situation: text(500, "Situation").min(1, "Décrivez la situation dangereuse"),
    existingMeasures: optText(1000, "Mesures existantes"),
    gravity: level("Gravité"),
    probability: level("Probabilité"),
    plannedAction: optText(1000, "Action prévue"),
    actionOwner: optText(120, "Responsable"),
    actionDue: z
      .union([z.string(), z.null()])
      .optional()
      .transform((v) => (v ?? "").trim() || null)
      .refine((v) => v === null || isCalendarDay(v), "Échéance invalide")
      .superRefine((v, c) => {
        const far = v && isCalendarDay(v) ? yearTooFar(todayParis(), v) : null;
        if (far) c.addIssue({ code: "custom", message: far });
      }),
    actionStatus: z
      .union([z.enum(ACTION_STATUSES.map((s) => s.code) as [string, ...string[]]), z.literal(""), z.null()])
      .optional()
      .transform((v) => v || null),
  })
  // Sans action, le responsable et l'échéance ne s'affichaient nulle part et ne rappelaient rien (C06-045).
  .refine((r) => r.plannedAction || (!r.actionStatus && !r.actionOwner && !r.actionDue), {
    message: "Décrivez l'action prévue, ou videz le responsable, l'échéance et l'état",
    path: ["plannedAction"],
  })
  .transform((r) => ({ ...r, actionStatus: r.plannedAction ? (r.actionStatus ?? "a_faire") : null }));
export type UnitInput = z.input<typeof unitSchema>;
export type RiskInput = z.input<typeof riskSchema>;

/* ───────────── Écriture ───────────── */

export async function audit(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  action: string,
  entityType: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
) {
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action,
    entityType,
    entityId,
    before: before ?? null,
    after: after ?? null,
  });
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Unité à modifier, verrouillée : un risque ajouté pendant que quelqu'un retire l'unité restait actif dans une unité
 * retirée, compté et rappelé sans être visible nulle part (C06-121).
 */
export async function loadUnit(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  const [u] = await dbx
    .select()
    .from(U)
    .where(and(eq(U.id, id), eq(U.organizationId, ctx.organizationId)))
    .for("no key update");
  if (!u) throw new ComplianceError("Unité de travail introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, u.establishmentId, dbx);
  if (u.archivedAt) throw new ComplianceError("Unité de travail supprimée.");
  return u;
}

/**
 * Risque à modifier, verrouillé comme son unité : une action marquée « Terminée » pendant que quelqu'un enregistrait le même
 * risque effaçait ce qu'il venait d'écrire dans les mesures existantes (C06-292).
 */
export async function loadRisk(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)))
    .for("no key update");
  if (!r) throw new ComplianceError("Risque introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.archivedAt) throw new ComplianceError("Risque supprimé.");
  return r;
}

export const uniqueName = (e: unknown) =>
  e instanceof Error && /duerp_units_name_uq/.test(`${e.message} ${(e as { cause?: Error }).cause?.message ?? ""}`);

/* ───────────── Versions publiées ───────────── */

export type DuerpSnapshot = {
  establishmentName: string;
  disclaimer: string;
  units: {
    name: string;
    description: string | null;
    headcount: number | null;
    risks: {
      hazard: string;
      situation: string;
      existingMeasures: string | null;
      gravity: number | null;
      probability: number | null;
      score: number | null;
      priority: string;
      plannedAction: string | null;
      actionOwner: string | null;
      actionDue: string | null;
      actionStatus: string | null;
      fromTemplate: boolean;
    }[];
  }[];
};
