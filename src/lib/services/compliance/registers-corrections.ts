import { randomUUID } from "node:crypto";
import { and, eq, sql, isNull, inArray, isNotNull } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { RESULTS, type ResultCode } from "@/lib/admin/safety";
import { type RegisterKind, topicOf, proposedNextDue, topicKey } from "@/lib/admin/registers";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";
import {
  type Tx,
  type RegisterEntryInput,
  isUuid,
  RegisterError,
  isTyped,
  registerEntrySchema,
  correctionRef,
  otherVersions,
} from "@/lib/services/compliance/registers-commun";
import { addRegisterEntry } from "@/lib/services/compliance/registers";

/** Registre d'un restaurant tenu avant ses lignes, toujours dans cet ordre (C12-365). */
export const registreTenu = (tx: Tx, establishmentId: string) =>
  unSeulGeste(tx, `registre-documents:${establishmentId}`);

/**
 * Intervention annulée qui avait complété la ligne d'un rapport : le rapport reste, ce qu'elle y avait écrit s'en va (C06-262).
 * Avant, le registre montré à la commission décrivait encore une visite qui n'avait pas eu lieu. Ce qu'une autre personne a
 * changé depuis n'est pas touché.
 */
export async function uncompleteReport(ctx: AccessContext, establishmentId: string, ref: string, tx: Tx) {
  await registreTenu(tx, establishmentId);
  const r = schema.registerEntries,
    J = schema.auditLog;
  type Part = { organism: string | null; nextDueOn: string | null };
  const done = await tx
    .select({ id: J.entityId, before: J.before, after: J.after })
    .from(J)
    .where(
      and(
        eq(J.organizationId, ctx.organizationId),
        eq(J.entityType, "register_entry"),
        eq(J.action, "register.complete"),
        sql`${J.after}->>'ref' = ${ref}`,
      ),
    );
  for (const { id, ...x } of done) {
    const was = x.before as Part,
      set = x.after as Part & { added: string | null };
    const [line] = await tx
      .select({ organism: r.organism, nextDueOn: r.nextDueOn, observations: r.observations })
      .from(r)
      .where(
        and(
          eq(r.id, id!),
          eq(r.organizationId, ctx.organizationId),
          eq(r.establishmentId, establishmentId),
          isNull(r.cancelledAt),
        ),
      );
    if (!line) continue;
    const next = {
      organism: line.organism === set.organism ? was.organism : line.organism,
      nextDueOn: line.nextDueOn === set.nextDueOn ? was.nextDueOn : line.nextDueOn,
      observations: (set.added ? line.observations?.replace(set.added, () => "") : line.observations)?.trim() || null,
    };
    await tx.update(r).set(next).where(eq(r.id, id!));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.uncomplete",
      entityType: "register_entry",
      entityId: id!,
      before: line,
      after: { ...next, ref },
    });
  }
}

/**
 * Corrige une ligne saisie à la main sans l'écraser : la ligne juste s'ajoute, l'ancienne reste, annulée. Avant, une faute
 * de frappe obligeait à annuler puis à tout ressaisir (C06-111). Un rapport se corrige dans Documents, une intervention sur
 * sa fiche : leur ligne suit toute seule.
 */
export async function correctRegisterEntry(
  ctx: AccessContext,
  id: string,
  input: Omit<RegisterEntryInput, "establishmentId" | "kind">,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  const r = schema.registerEntries;
  return dbx.transaction(async (tx) => {
    const mine = and(eq(r.id, id), eq(r.organizationId, ctx.organizationId));
    const [at] = await tx.select({ establishmentId: r.establishmentId }).from(r).where(mine);
    if (at) await registreTenu(tx, at.establishmentId);
    const [old] = await tx.select().from(r).where(mine).for("no key update");
    if (!old) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, old.establishmentId, tx);
    if (old.cancelledAt) throw new RegisterError("Cette ligne est annulée ou déjà corrigée : rechargez la page.");
    if (!isTyped(old))
      throw new RegisterError("Cette ligne vient d'un rapport ou d'une intervention : corrigez-la à cet endroit.");
    const kind = old.kind as RegisterKind;
    const d = registerEntrySchema.parse({ ...input, establishmentId: old.establishmentId, kind });
    const title = d.title ?? topicOf(kind, d.topic)?.label ?? old.title;
    const same = (
      [
        "topic",
        "employeeId",
        "quantity",
        "size",
        "organism",
        "performedOn",
        "nextDueOn",
        "result",
        "participants",
        "durationMinutes",
        "observations",
      ] as const
    ).every((k) => (d[k] ?? null) === (old[k] ?? null));
    if (same && title === old.title) throw new RegisterError("Rien n'a changé : modifiez au moins un champ.");
    // Date proposée par ALTAIR et laissée telle quelle : elle suit la date ou le type corrigé.
    const proposed = old.nextDueOn === proposedNextDue(kind, old.topic, old.performedOn);
    const nextDueOn = proposed && d.nextDueOn === old.nextDueOn ? null : d.nextDueOn;
    await tx
      .update(r)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: "Corrigé, voir la ligne qui la remplace" })
      .where(eq(r.id, id));
    const row = await addRegisterEntry(
      ctx,
      { ...d, nextDueOn },
      today,
      tx as unknown as DB,
      `${correctionRef(id)}#${randomUUID()}`,
      old.employeeId,
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.correct",
      entityType: "register_entry",
      entityId: row.id,
      after: { corrects: id },
    });
    return row;
  });
}

/** Annule une ligne (jamais supprimée) avec un motif. */
export async function cancelRegisterEntry(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  const why = motifSaisi(reason);
  if (why.length < 3) throw new RegisterError("Indiquez le motif de l'annulation.");
  const r = schema.registerEntries;
  const [row] = await dbx
    .select()
    .from(r)
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.cancelledAt) throw new RegisterError("Cette ligne est déjà annulée.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(r)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 500) })
      .where(and(eq(r.id, id), isNull(r.cancelledAt)))
      .returning({ id: r.id });
    if (!done) throw new RegisterError("Cette ligne est déjà annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.cancel",
      entityType: "register_entry",
      entityId: id,
      before: { cancelledAt: null },
      after: { reason: why },
    });
  });
}

/** Remet une ligne annulée par erreur. Refusé si le même contrôle a été noté de nouveau à la même date (C06-075). */
export async function restoreRegisterEntry(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  const r = schema.registerEntries;
  await dbx.transaction(async (tx) => {
    const mine = and(eq(r.id, id), eq(r.organizationId, ctx.organizationId));
    const [at] = await tx.select({ establishmentId: r.establishmentId }).from(r).where(mine);
    if (!at) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, at.establishmentId, tx);
    await registreTenu(tx, at.establishmentId);
    // Lue une fois le registre tenu : corrigée par un collègue pendant l'attente, l'ancienne ligne revenait à côté de la
    // nouvelle (C12-365).
    const [row] = await tx.select().from(r).where(mine);
    if (!row) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
    const same = await tx
      .select({ topic: r.topic, title: r.title })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.establishmentId, row.establishmentId),
          eq(r.kind, row.kind),
          eq(r.topic, row.topic),
          eq(r.performedOn, row.performedOn),
          isNull(r.cancelledAt),
          row.employeeId ? eq(r.employeeId, row.employeeId) : undefined,
          row.supplierId ? eq(r.supplierId, row.supplierId) : undefined,
        ),
      );
    if (row.cancelledAt && same.some((x) => topicKey(x) === topicKey(row)))
      throw new RegisterError("Une autre ligne existe déjà pour la même date : annulez-la d'abord.");
    const versions = await otherVersions(ctx, row.establishmentId, id, tx);
    if (row.cancelledAt && versions.size) {
      const [active] = await tx
        .select({ on: r.performedOn })
        .from(r)
        .where(and(eq(r.organizationId, ctx.organizationId), inArray(r.id, [...versions]), isNull(r.cancelledAt)));
      if (active)
        throw new RegisterError(
          `Cette ligne est déjà au registre, corrigée à la date du ${active.on.split("-").reverse().join("/")} : annulez-la d'abord.`,
        );
    }
    const [done] = await tx
      .update(r)
      .set({ cancelledAt: null, cancelledBy: null, cancelReason: null })
      .where(and(eq(r.id, id), isNotNull(r.cancelledAt)))
      .returning({ id: r.id });
    if (!done) throw new RegisterError("Cette ligne n'est pas annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.restore",
      entityType: "register_entry",
      entityId: id,
      before: { cancelledAt: row.cancelledAt, reason: row.cancelReason },
      after: { cancelledAt: null },
    });
  });
}

/** Résultat d'un rapport, écrit sur sa ligne. L'appelant a vérifié les droits. Rend false s'il n'y a rien à changer. */
async function writeResult(
  ctx: AccessContext,
  id: string,
  input: { result: string; observations?: string | null },
  dbx: DB,
): Promise<boolean> {
  const result = RESULTS.find((x) => x.code === input.result)?.code;
  if (!result) throw new RegisterError("Choisissez le résultat écrit sur le rapport.");
  const notes = input.observations?.trim();
  if (notes && notes.length > 2000) throw new RegisterError("Observations : 2 000 caractères au plus.");
  const r = schema.registerEntries;
  return dbx.transaction(async (tx) => {
    const [old] = await tx
      .select()
      .from(r)
      .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId), eq(r.kind, "controle")))
      .for("no key update");
    if (!old) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, old.establishmentId, tx);
    if (old.cancelledAt) throw new RegisterError("Cette ligne est annulée : rechargez la page.");
    if (old.source !== "document") throw new RegisterError("Cette ligne se modifie avec « Corriger ».");
    const before = { result: old.result, observations: old.observations };
    const after = { result, observations: input.observations === undefined ? old.observations : notes || null };
    if (before.result === after.result && before.observations === after.observations) return false;
    await tx.update(r).set(after).where(eq(r.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.complete",
      entityType: "register_entry",
      entityId: id,
      establishmentId: old.establishmentId,
      before,
      after,
    });
    return true;
  });
}

/** Au registre : « Noter le résultat » d'un rapport déposé. Sa ligne ne se corrigeait nulle part (C06-424). */
export async function noteReportResult(
  ctx: AccessContext,
  id: string,
  input: { result: string; observations?: string | null },
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  return writeResult(ctx, id, input, dbx);
}

/** Au dépôt : le résultat choisi avec le rapport, sur la ligne qu'il vient d'écrire (C06-423). Rend le résultat noté, ou null. */
export async function noteDepositResult(
  ctx: AccessContext,
  documentId: string,
  performedOn: string,
  result: string,
  dbx: DB = defaultDb,
): Promise<ResultCode | null> {
  assertPermission(ctx, "documents.manage");
  const r = schema.registerEntries;
  const [line] = await dbx
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.documentId, documentId),
        eq(r.performedOn, performedOn),
        eq(r.kind, "controle"),
        eq(r.source, "document"),
        isNull(r.cancelledAt),
      ),
    );
  if (!line) return null;
  await writeResult(ctx, line.id, { result }, dbx);
  return result as ResultCode;
}
