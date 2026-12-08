/**
 * Signature du planning de la semaine par le salarié (v0.265) : dans l'application « Mon planning », le salarié signe au
 * doigt le planning publié de sa semaine. La signature garde une empreinte de ses horaires : si le planning change
 * ensuite, elle n'est plus à jour et le salarié doit signer à nouveau. Le responsable voit qui a signé et reçoit une
 * alerte pour les plannings non signés d'une semaine commencée.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { DrawnSignatureError, parseDrawnSignature } from "@/lib/documents/drawn-signature";
import { addDays, mondayOf } from "@/lib/team/planning";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";

export class PlanningSignatureError extends Error {}
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

type ShiftLike = { date: string; startTime: string; endTime: string; breakMinutes: number };
type AbsenceLike = { date: string; kind: string; part: string };
/** Empreinte des horaires et absences d'un salarié sur la semaine (ordre indifférent). */
export function weekContentHash(shifts: ShiftLike[], absences: AbsenceLike[]) {
  const lines = [...shifts.map((s) => `S|${s.date}|${s.startTime.slice(0, 5)}|${s.endTime.slice(0, 5)}|${s.breakMinutes}`), ...absences.map((a) => `A|${a.date}|${a.kind}|${a.part}`)].sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

async function weekContent(dbx: DB, organizationId: string, employeeId: string, monday: string) {
  const sunday = addDays(monday, 6);
  const [shifts, absences] = await Promise.all([
    dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, organizationId), eq(schema.shifts.employeeId, employeeId), gte(schema.shifts.date, monday), lte(schema.shifts.date, sunday))),
    dbx.select().from(schema.planningAbsences).where(and(eq(schema.planningAbsences.organizationId, organizationId), eq(schema.planningAbsences.employeeId, employeeId), gte(schema.planningAbsences.date, monday), lte(schema.planningAbsences.date, sunday))),
  ]);
  return { shifts, absences, hash: weekContentHash(shifts, absences) };
}

async function me(ctx: AccessContext, dbx: DB) {
  assertPermission(ctx, "self.view");
  const [e] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId)))
    .orderBy(sql`${schema.employees.archivedAt} IS NULL DESC`, desc(schema.employees.createdAt));
  if (!e) throw new PlanningSignatureError("Votre compte n'est relié à aucune fiche salarié.");
  return e;
}

async function isPublished(dbx: DB, establishmentId: string, monday: string) {
  const [w] = await dbx.select({ at: schema.planningWeeks.publishedAt }).from(schema.planningWeeks)
    .where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, monday)));
  return !!w?.at;
}

/** État de la signature du salarié connecté pour la semaine de `anyDate`. */
export async function myWeekSignature(ctx: AccessContext, anyDate: string, dbx: DB = defaultDb) {
  if (!isoDate.test(anyDate)) throw new PlanningSignatureError("Date invalide.");
  const e = await me(ctx, dbx);
  const monday = mondayOf(anyDate);
  const [sig] = await dbx.select({ signedAt: schema.planningSignatures.signedAt, hash: schema.planningSignatures.contentHash }).from(schema.planningSignatures)
    .where(and(eq(schema.planningSignatures.employeeId, e.id), eq(schema.planningSignatures.weekStart, monday)));
  const { hash, shifts } = await weekContent(dbx, ctx.organizationId, e.id, monday);
  return { monday, signedAt: sig?.signedAt ?? null, upToDate: !!sig && sig.hash === hash, hasShifts: shifts.length > 0 };
}

/** Le salarié signe son planning publié de la semaine (signature tracée obligatoire). Signer à nouveau remplace la signature. */
export async function signMyWeek(ctx: AccessContext, anyDate: string, drawing: string, dbx: DB = defaultDb) {
  if (!isoDate.test(anyDate)) throw new PlanningSignatureError("Date invalide.");
  const e = await me(ctx, dbx);
  const monday = mondayOf(anyDate);
  if (!(await isPublished(dbx, e.establishmentId, monday))) throw new PlanningSignatureError("Ce planning n'est pas encore publié.");
  let png: Uint8Array | null;
  try { png = parseDrawnSignature(drawing); } catch (err) { if (err instanceof DrawnSignatureError) throw new PlanningSignatureError(err.message); throw err; }
  if (!png) throw new PlanningSignatureError("Tracez votre signature pour signer votre planning.");
  const { hash } = await weekContent(dbx, ctx.organizationId, e.id, monday);
  const T = schema.planningSignatures;
  await dbx.transaction(async (tx) => {
    await tx.insert(T).values({ organizationId: ctx.organizationId, establishmentId: e.establishmentId, employeeId: e.id, weekStart: monday, contentHash: hash, signaturePng: Buffer.from(png!), userId: ctx.userId })
      .onConflictDoUpdate({ target: [T.employeeId, T.weekStart], set: { contentHash: hash, signaturePng: Buffer.from(png!), signedAt: new Date(), userId: ctx.userId, establishmentId: e.establishmentId } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "planning.sign", entityType: "employee", entityId: e.id, establishmentId: e.establishmentId, after: { week: monday, hash } });
  });
}

export type SignatureState = { status: "signe" | "a_resigner" | "non_signe"; signedAt: Date | null };

/**
 * Signatures d'une semaine pour les salariés d'un établissement qui y ont au moins un shift : signé (à jour), à signer à
 * nouveau (planning modifié depuis) ou non signé. Vide si la semaine n'est pas publiée.
 */
export async function weekSignatures(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB = defaultDb): Promise<Map<string, SignatureState>> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const out = new Map<string, SignatureState>();
  if (!isoDate.test(monday) || !(await isPublished(dbx, establishmentId, monday))) return out;
  const sunday = addDays(monday, 6);
  const shifts = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, establishmentId),
    isNotNull(schema.shifts.employeeId), gte(schema.shifts.date, monday), lte(schema.shifts.date, sunday))).orderBy(asc(schema.shifts.date));
  const ids = [...new Set(shifts.map((s) => s.employeeId!))];
  if (!ids.length) return out;
  const [sigs] = await Promise.all([
    dbx.select({ employeeId: schema.planningSignatures.employeeId, hash: schema.planningSignatures.contentHash, signedAt: schema.planningSignatures.signedAt }).from(schema.planningSignatures)
      .where(and(eq(schema.planningSignatures.organizationId, ctx.organizationId), inArray(schema.planningSignatures.employeeId, ids), eq(schema.planningSignatures.weekStart, monday))),
  ]);
  for (const id of ids) {
    // Empreinte sur tous les shifts du salarié de la semaine (y compris dans un autre établissement de l'organisation).
    const { hash } = await weekContent(dbx, ctx.organizationId, id, monday);
    const sig = sigs.find((x) => x.employeeId === id);
    out.set(id, !sig ? { status: "non_signe", signedAt: null } : sig.hash === hash ? { status: "signe", signedAt: sig.signedAt } : { status: "a_resigner", signedAt: sig.signedAt });
  }
  return out;
}
