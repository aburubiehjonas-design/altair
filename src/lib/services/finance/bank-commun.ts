import { typedNumber } from "@/lib/format/nombre-saisi";
import { sql, and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class BankError extends DomainError {}
export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
/** Montant saisi : « 1 234,56 », « -850 » ; renvoie une chaîne décimale. */
export const amountStr = (signed: boolean) =>
  z
    .string()
    .trim()
    .transform((v) => typedNumber(v))
    .refine(
      (v) => (signed ? /^-?\d{1,13}(\.\d{1,2})?$/ : /^\d{1,13}(\.\d{1,2})?$/).test(v),
      signed ? "Montant invalide (ex. -1250,00)" : "Montant invalide (ex. 1250,00)",
    );

/* ───────── Comptes ───────── */

/** Filtre SQL : opération d'un compte non archivé (un compte archivé ne compte plus nulle part). */
export const activeAccount = (accountCol: typeof schema.bankTransactions.accountId) =>
  sql`exists (select 1 from ${schema.bankAccounts} ba where ba.id = ${accountCol} and ba.archived_at is null)`;

export async function loadAccount(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new BankError("Compte introuvable.", { code: "introuvable" });
  const [a] = await dbx
    .select()
    .from(schema.bankAccounts)
    .where(and(eq(schema.bankAccounts.id, id), eq(schema.bankAccounts.organizationId, ctx.organizationId)));
  if (!a) throw new BankError("Compte introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, a.establishmentId, dbx);
  return a;
}
