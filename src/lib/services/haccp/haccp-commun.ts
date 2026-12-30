import { jourParis } from "@/lib/format/date-heure";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { lotDuCode } from "@/lib/stock/gs1";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { parseTemperature } from "@/lib/haccp/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { HaccpError } from "@/lib/haccp/errors";

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const parisDay = (d: Date) => jourParis(d);
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
/** N° de lot : une douchette y écrit parfois tout le code du carton. */
export const optLot = optText(60).transform((v) => (v ? lotDuCode(v) : v));
export const optTemp = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    if (!v || !v.trim()) return null;
    try {
      return parseTemperature(v);
    } catch (e) {
      c.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  });

export async function loadEquipment(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, id), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new HaccpError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/**
 * Lignes d'un même envoi (relevés d'une tournée, postes de nettoyage cochés). La page montre tout dans un seul formulaire :
 * à 200, une très grande cuisine qui cochait tout lisait « Trop d'éléments » et ne pouvait plus valider (tour 243).
 */
export const MAX_LIGNES_PAR_ENVOI = 1000;
