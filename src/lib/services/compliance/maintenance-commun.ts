/** Maintenance : contrôles de saisie et lecture d'un équipement, partagés. */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { toDecimal } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
export const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
export const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export async function loadEquipment(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, id), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Au-delà, c'est une faute de frappe : un seul montant faux rendait les coûts de l'année inutilisables (C06-254). */
const MAX_COST = 1_000_000;

/**
 * Montant HT facultatif saisi à la française (« 180,50 ») : chaîne Decimal à 2 décimales, jamais de flottant. Trois chiffres
 * après la virgule (« 1,250 ») ne sont pas arrondis : c'est souvent un millier, noté 1,25 € sans rien dire (C06-254).
 */
export const cost = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    const s = typedNumber(v ?? "");
    if (!s) return null;
    try {
      const d = toDecimal(s, "Coût");
      if (d.isNegative()) throw new Error();
      const wrong = d.gt(MAX_COST)
        ? "Montant trop élevé : 1 000 000 € au plus. Vérifiez le nombre de zéros."
        : /\.\d{3}$/.test(s) || d.decimalPlaces() > 2
          ? "Deux chiffres au plus après la virgule. Pour mille deux cent cinquante euros, écrivez 1250."
          : null;
      if (!wrong) return d.toFixed(2);
      c.addIssue({ code: "custom", message: wrong });
      return z.NEVER;
    } catch {
      c.addIssue({ code: "custom", message: "Coût invalide (ex. 180,50)" });
      return z.NEVER;
    }
  });

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
