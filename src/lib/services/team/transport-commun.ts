/** Titres de transport : contrôle de la saisie, justificatifs et relances rouvertes, partagés. */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { createHash } from "node:crypto";
import { and, eq, inArray, asc, ne, lte, gte } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { sealFileData } from "@/lib/team/file-crypt";
import { MAX_FILE_BYTES, sniffMime } from "@/lib/services/team/employee-commun";
import { type TransportPass, type PassReview, PASS_KIND_CODES, validatePassInput } from "@/lib/team/transport";
import { toDecimal } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class TransportError extends DomainError {}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
export const P = schema.employeeTransportPasses;
export const R = schema.employeeTransportRequests;

type PassRow = typeof P.$inferSelect;
const toPass = (r: PassRow, hash?: string | null): TransportPass => ({
  id: r.id,
  employeeId: r.employeeId,
  kind: r.kind,
  amount: r.amount,
  coverStart: r.coverStart,
  coverEnd: r.coverEnd,
  employerRatePct: r.employerRatePct,
  review: r.review as PassReview,
  fileHash: hash ?? null,
});

/**
 * Empreintes des justificatifs déposés. Tableau, paie et espace du salarié écartent le même fichier déposé deux fois : la paie
 * lisait les titres sans l'empreinte et remboursait ce que le tableau écartait (C02-185).
 */
export async function passFileHashes(organizationId: string, employeeIds: string[], dbx: DB) {
  const F = schema.employeeFiles;
  const files = await dbx
    .select({ id: F.id, sha256: F.sha256 })
    .from(F)
    .where(and(eq(F.organizationId, organizationId), inArray(F.employeeId, employeeIds), eq(F.category, "transport")));
  const hashOf = new Map(files.map((f) => [f.id, f.sha256]));
  return (p: PassRow) => toPass(p, p.fileId ? hashOf.get(p.fileId) : null);
}

/** Minutes hebdomadaires du contrat (« 24.00 » → 1 440), null si inconnues (extra). */
export function weekMinutes(weeklyHours: string | null): number | null {
  if (!weeklyHours) return null;
  const m = toDecimal(weeklyHours, "heures").times(60).toDecimalPlaces(0);
  return m.isZero() ? null : Number(m.toString());
}

export const passInput = z.object({
  kind: z.enum(PASS_KIND_CODES),
  operator: z.string().trim().max(80).optional().nullable(),
  amount: z
    .string()
    .trim()
    .transform((v) => typedNumber(v, ""))
    .pipe(z.string().regex(/^\d{1,5}(\.\d{1,2})?$/, "Prix illisible (ex. 14,50).")),
  coverStart: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de début incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de début incomplète : choisissez le jour, le mois et l'année."),
  coverEnd: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de fin incomplète : choisissez le jour, le mois et l'année.")
    .refine(isCalendarDay, "Date de fin incomplète : choisissez le jour, le mois et l'année."),
  employerRatePct: z
    .string()
    .trim()
    .default("50")
    .transform((v) => v.replace(",", ".").replace("%", "").trim() || "50"),
});
export type PassInput = z.input<typeof passInput>;

export function parsePass(input: PassInput) {
  const d = passInput.safeParse(input);
  if (!d.success) throw new TransportError(d.error.issues[0]?.message ?? "Saisie invalide.");
  const errors = validatePassInput(d.data);
  if (errors.length) throw new TransportError(errors[0]!);
  return d.data;
}

export async function storeFile(
  tx: DB,
  ctx: AccessContext,
  employeeId: string,
  file: { fileName: string; bytes: Uint8Array },
  title: string,
) {
  if (!file.bytes.length) throw new TransportError("Fichier vide.");
  if (file.bytes.length > MAX_FILE_BYTES)
    throw new TransportError("Fichier trop lourd (5 Mo au maximum). Prenez plutôt une photo.");
  const mime = sniffMime(file.bytes);
  if (!mime) throw new TransportError("Ce fichier ne convient pas : prenez une photo ou choisissez un PDF.");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const F = schema.employeeFiles;
  const [dup] = await tx
    .select({ id: F.id })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), eq(F.sha256, sha256)))
    .orderBy(asc(F.createdAt))
    .limit(1);
  const [row] = await tx
    .insert(F)
    .values({
      organizationId: ctx.organizationId,
      employeeId,
      category: "transport",
      title: title.slice(0, 120),
      period: null,
      fileName: file.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "justificatif",
      mime,
      size: file.bytes.length,
      data: sealFileData(file.bytes),
      sha256,
      duplicateOfId: dup?.id ?? null,
      visibleToEmployee: true,
      uploadedBy: ctx.userId,
    })
    .returning({ id: F.id });
  return { id: row!.id, sha256, duplicateOf: dup?.id ?? null };
}

/**
 * Titre retiré ou refusé : la demande de justificatif à laquelle il répondait redevient ouverte, sauf si un autre titre couvre
 * les mêmes dates. Renvoie ces autres titres. À appeler une fois le titre supprimé ou marqué refusé.
 */
export async function reopenRequests(
  tx: Pick<DB, "select" | "update">,
  p: { employeeId: string; coverStart: string; coverEnd: string },
) {
  const others = await tx
    .select({ review: P.review })
    .from(P)
    .where(
      and(
        eq(P.employeeId, p.employeeId),
        ne(P.review, "refuse"),
        lte(P.coverStart, p.coverEnd),
        gte(P.coverEnd, p.coverStart),
      ),
    );
  if (!others.length)
    await tx
      .update(R)
      .set({ answer: null, answeredAt: null })
      .where(
        and(
          eq(R.employeeId, p.employeeId),
          eq(R.answer, "depose"),
          gte(R.month, p.coverStart.slice(0, 7)),
          lte(R.month, p.coverEnd.slice(0, 7)),
        ),
      );
  return others;
}

export const frRange = (a: string, b: string) =>
  `${a.slice(8, 10)}/${a.slice(5, 7)}/${a.slice(0, 4)} au ${b.slice(8, 10)}/${b.slice(5, 7)}/${b.slice(0, 4)}`;
