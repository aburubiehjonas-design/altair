/**
 * Registres de conformité sans papier (v0.162) : EPI remis, exercices incendie, contrôles réglementaires réels,
 * attestations de vigilance des fournisseurs.
 *
 * Automatique d'abord (CLAUDE.md, ADR-173) :
 * - Contrôles : chaque rapport rangé dans Documents (lignes « Sécurité et contrôles » et catégorie « Contrôles
 *   réglementaires ») devient une ligne du registre, avec sa date, son organisme et son échéance, sans ressaisie.
 * - Vigilance : les fournisseurs concernés sont trouvés dans les achats des 12 derniers mois (seuil de 5 000 € HT) ;
 *   il ne reste qu'à ranger l'attestation reçue.
 * - Prochaine échéance proposée selon une périodicité sourcée, à valider par un professionnel.
 * Jamais supprimé : une ligne erronée est annulée avec un motif (audit conservé).
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, like, lte, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { Money } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import {
  REGISTER_KINDS,
  TOPICS,
  WORKS_TOPIC,
  isNamedTopic,
  latestByTopic,
  proposedNextDue,
  topicKey,
  topicOf,
  vigilanceConcerned,
  vigilanceState,
  type RegisterKind,
} from "@/lib/admin/registers";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { SERIES_PREFIX, baseCode } from "@/lib/business-docs/checklist";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { isCalendarDay } from "@/lib/format/date-heure";
import { todayParis } from "@/lib/web/scope";
import { motifSaisi } from "@/lib/format/motif";
import { relatedTo } from "@/lib/admin/corrections";

export class RegisterError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);
const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");

export const registerEntrySchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(REGISTER_KINDS.map((k) => k.code) as [RegisterKind, ...RegisterKind[]], { message: "Registre inconnu" }),
  topic: z.string().trim().min(1, "Type obligatoire").max(40),
  title: optText(160),
  employeeId: optUuid("Salarié invalide"),
  supplierId: optUuid("Fournisseur invalide"),
  organism: optText(160),
  performedOn: isoDate,
  /** Vide : échéance proposée par ALTAIR selon la périodicité du type. */
  nextDueOn: optDate,
  quantity: optInt(1, 1000, "Quantité entre 1 et 1 000"),
  size: optText(20),
  result: z
    .enum(["conforme", "reserves", "non_conforme", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  participants: optInt(0, 10000, "Nombre de participants invalide"),
  durationMinutes: optInt(1, 1440, "Durée entre 1 et 1 440 minutes"),
  observations: optText(2000),
  documentId: optUuid("Document invalide"),
});
export type RegisterEntryInput = z.input<typeof registerEntrySchema>;

/** Ajoute une ligne à un registre. Droits : conformité (gestion). */
export async function addRegisterEntry(
  ctx: AccessContext,
  input: RegisterEntryInput,
  today: string,
  dbx: DB = defaultDb,
  /** Ligne écrite avec une intervention d'entretien : annulée avec elle, sauf si un rapport l'a rejointe. */
  sourceRef: string | null = null,
  /** Salarié déjà sur la ligne corrigée : il a pu changer d'établissement depuis. */
  known: string | null = null,
) {
  assertPermission(ctx, "compliance.manage");
  const d = registerEntrySchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const topic = topicOf(d.kind, d.topic);
  if (!topic) throw new RegisterError("Type inconnu pour ce registre.");
  if (d.performedOn > today)
    throw new RegisterError("La date ne peut pas être dans le futur : le registre consigne ce qui a été fait.");
  if (d.kind === "epi" && !d.employeeId) throw new RegisterError("Indiquez le salarié à qui l'équipement a été remis.");
  if (d.kind === "epi" && d.topic === "autre" && !d.title) throw new RegisterError("Écrivez le nom de cet équipement.");
  if (d.kind === "vigilance" && !d.supplierId) throw new RegisterError("Indiquez le fournisseur de l'attestation.");
  // Un exercice sans personne comptait comme fait et éteignait le rappel pour six mois (C06-204).
  if (d.kind === "exercice_incendie" && !d.participants)
    throw new RegisterError("Indiquez le nombre de participants à l'exercice : au moins une personne.");
  // Un nom écrit sous un autre type était perdu : le monte-charge devenait un contrôle des extincteurs (C06-074).
  if (d.kind === "controle" && d.topic === "autre" && !d.title)
    throw new RegisterError("Écrivez le nom de ce contrôle : ascenseur, monte-charge…");
  if (d.kind === "controle" && d.topic === WORKS_TOPIC && !d.title)
    throw new RegisterError("Écrivez la nature des travaux : cloison déplacée, cuisine refaite…");
  if (d.kind === "controle" && !isNamedTopic(d.topic) && d.title && d.title !== topic.label)
    throw new RegisterError(
      `Vous avez écrit « ${d.title} » mais choisi « ${topic.label} ». Choisissez « Autre contrôle », ou videz le nom.`,
    );
  if (d.employeeId) {
    const [e] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.id, d.employeeId),
          eq(schema.employees.organizationId, ctx.organizationId),
          d.employeeId === known ? undefined : eq(schema.employees.establishmentId, d.establishmentId),
        ),
      );
    if (!e) throw new RegisterError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
  }
  if (d.supplierId) {
    const [s] = await dbx
      .select({ id: schema.suppliers.id })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, d.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
    if (!s) throw new RegisterError("Fournisseur introuvable.", { code: "introuvable" });
  }
  if (d.documentId) await ownDocument(ctx, d.documentId, d.establishmentId, dbx);
  const nextDueOn = d.nextDueOn ?? proposedNextDue(d.kind, d.topic, d.performedOn);
  if (nextDueOn && nextDueOn < d.performedOn)
    throw new RegisterError("L'échéance ne peut pas précéder la date de réalisation.");
  const far = yearTooFar(d.performedOn, d.nextDueOn);
  if (far) throw new RegisterError(far);
  return dbx.transaction(async (tx) => {
    if (d.kind === "controle") {
      const done = await completeReport(ctx, d, topic.label, tx, sourceRef);
      if (done) return done;
    }
    const [row] = await tx
      .insert(schema.registerEntries)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        kind: d.kind,
        topic: d.topic,
        title: d.title ?? topic.label,
        employeeId: d.employeeId,
        supplierId: d.supplierId,
        organism: d.organism,
        performedOn: d.performedOn,
        nextDueOn,
        quantity: d.quantity,
        size: d.size,
        result: d.result,
        participants: d.participants,
        durationMinutes: d.durationMinutes,
        observations: d.observations,
        documentId: d.documentId,
        source: "saisie",
        sourceRef,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.add",
      entityType: "register_entry",
      entityId: row!.id,
      after: { ...d, nextDueOn },
    });
    return row!;
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Plusieurs équipements remis le même jour à un salarié, comme à son arrivée : une ligne chacun, toutes ou aucune (C06-189).
 * La taille, la quantité et la date de remplacement ne valent que pour le premier.
 */
export async function addHandover(
  ctx: AccessContext,
  input: Omit<RegisterEntryInput, "kind">,
  also: readonly string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const others = [...new Set(also)].filter((t) => t && t !== input.topic);
  if (others.includes("autre")) throw new RegisterError("Un autre équipement se note à part, avec son nom.");
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const rows = [await addRegisterEntry(ctx, { ...input, kind: "epi" }, today, t)];
    const { establishmentId, employeeId, performedOn } = input;
    for (const topic of others)
      rows.push(
        await addRegisterEntry(
          ctx,
          { establishmentId, employeeId, performedOn, kind: "epi", topic, quantity: 1 },
          today,
          t,
        ),
      );
    return rows;
  });
}

/**
 * Une visite qui couvre plusieurs contrôles : une ligne chacun, toutes ou aucune, au lieu de ressaisir la même date et le même
 * organisme (C06-185). Chaque ligne a sa propre échéance. Des réserves, une prochaine date ou une observation écrites dans le
 * formulaire ne concernent que le premier contrôle : elles ne sont jamais recopiées sur les autres.
 */
export async function addControlVisit(
  ctx: AccessContext,
  input: Omit<RegisterEntryInput, "kind">,
  also: readonly string[],
  today: string,
  dbx: DB = defaultDb,
  /** Exercice : l'évacuation, le rappel des consignes et les extincteurs se font souvent le même jour (C06-203). */
  kind: "controle" | "exercice_incendie" = "controle",
) {
  assertPermission(ctx, "compliance.manage");
  const others = [...new Set(also)].filter((t) => t && t !== input.topic);
  if (others.some(isNamedTopic)) throw new RegisterError("Un autre contrôle se note à part, avec son nom.");
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    const rows = [await addRegisterEntry(ctx, { ...input, kind }, today, t)];
    for (const topic of others)
      rows.push(
        await addRegisterEntry(
          ctx,
          {
            establishmentId: input.establishmentId,
            kind,
            topic,
            performedOn: input.performedOn,
            organism: input.organism,
            participants: input.participants,
            result: input.result === "conforme" ? "conforme" : null,
          },
          today,
          t,
        ),
      );
    return rows;
  });
}

/**
 * Contrôles ou exercices qui viennent d'être notés et qui étaient déjà au registre le même jour, souvent écrits par un collègue
 * (C05-126). Deux passages le même jour restent possibles : rien n'est refusé, la personne est seulement prévenue.
 */
export async function alreadyThatDay(
  ctx: AccessContext,
  written: readonly {
    id: string;
    establishmentId: string;
    kind: string;
    topic: string;
    title: string;
    performedOn: string;
  }[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "compliance.view");
  const [first] = written;
  if (!first) return [];
  await requireEstablishment(ctx, first.establishmentId, dbx);
  const r = schema.registerEntries;
  const there = await dbx
    .select({ topic: r.topic, title: r.title })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, first.establishmentId),
        eq(r.kind, first.kind),
        eq(r.performedOn, first.performedOn),
        isNull(r.cancelledAt),
        notInArray(
          r.id,
          written.map((x) => x.id),
        ),
      ),
    );
  const known = new Set(there.map(topicKey));
  return written.filter((x) => known.has(topicKey(x))).map((x) => x.title);
}

/**
 * Le rapport de ce contrôle, à la même date, est déjà au registre sans résultat : ce qui est noté complète sa ligne au lieu
 * d'en ajouter une seconde pour le même passage (C06-054). Rend null s'il n'y a rien à compléter.
 */
async function completeReport(
  ctx: AccessContext,
  d: z.output<typeof registerEntrySchema>,
  label: string,
  tx: Tx,
  sourceRef: string | null,
) {
  // Une ligne liée à un autre document choisi garde son propre lien.
  if (d.documentId) return null;
  await unSeulGeste(tx, `registre-documents:${d.establishmentId}`);
  const r = schema.registerEntries;
  const same = await tx
    .select()
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, d.establishmentId),
        eq(r.kind, "controle"),
        eq(r.topic, d.topic),
        eq(r.performedOn, d.performedOn),
        eq(r.source, "document"),
        isNull(r.result),
        isNull(r.cancelledAt),
      ),
    )
    .orderBy(desc(r.createdAt));
  const key = topicKey({ topic: d.topic, title: d.title ?? label });
  const before = same.find((x) => topicKey(x) === key);
  if (!before) return null;
  const after = {
    result: d.result,
    organism: before.organism ?? d.organism,
    nextDueOn: d.nextDueOn ?? before.nextDueOn,
    observations: [before.observations, d.observations].filter(Boolean).join("\n") || null,
  };
  const [row] = await tx.update(r).set(after).where(eq(r.id, before.id)).returning();
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "register.complete",
    entityType: "register_entry",
    entityId: before.id,
    before: {
      result: before.result,
      organism: before.organism,
      nextDueOn: before.nextDueOn,
      observations: before.observations,
    },
    // De quoi retirer cet ajout si l'intervention qui l'a écrit est annulée.
    after: { ...after, ...(sourceRef ? { ref: sourceRef, added: d.observations } : {}) },
  });
  return row!;
}

/**
 * Intervention annulée qui avait complété la ligne d'un rapport : le rapport reste, ce qu'elle y avait écrit s'en va (C06-262).
 * Avant, le registre montré à la commission décrivait encore une visite qui n'avait pas eu lieu. Ce qu'une autre personne a
 * changé depuis n'est pas touché.
 */
export async function uncompleteReport(ctx: AccessContext, establishmentId: string, ref: string, tx: Tx) {
  await unSeulGeste(tx, `registre-documents:${establishmentId}`);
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

async function ownDocument(ctx: AccessContext, documentId: string, establishmentId: string, dbx: DB) {
  const [doc] = await dbx
    .select({ id: schema.businessDocuments.id })
    .from(schema.businessDocuments)
    .where(
      and(
        eq(schema.businessDocuments.id, documentId),
        eq(schema.businessDocuments.organizationId, ctx.organizationId),
        eq(schema.businessDocuments.establishmentId, establishmentId),
      ),
    );
  if (!doc) throw new RegisterError("Document introuvable dans cet établissement.", { code: "introuvable" });
}

const correctionRef = (id: string) => `correction:${id}`;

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
    const [old] = await tx
      .select()
      .from(r)
      .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)))
      .for("no key update");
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

/** Ligne écrite à la main, sans rapport ni intervention derrière elle. */
export const isTyped = (e: { source: string; sourceRef: string | null; documentId: string | null }) =>
  e.source === "saisie" && !e.documentId && (!e.sourceRef || e.sourceRef.startsWith("correction:"));

/** Les autres versions de la même ligne, avant et après chaque correction. */
async function otherVersions(ctx: AccessContext, establishmentId: string, id: string, tx: Pick<DB, "select">) {
  const r = schema.registerEntries;
  const links = (
    await tx
      .select({ id: r.id, ref: r.sourceRef, cancelledAt: r.cancelledAt })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.establishmentId, establishmentId),
          like(r.sourceRef, "correction:%"),
        ),
      )
  ).map((x) => ({ ...x, corrects: x.ref!.slice("correction:".length).split("#")[0]! }));
  const family = relatedTo(
    id,
    links.map((x) => [x.id, x.corrects]),
  );
  family.delete(id);
  return family;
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
    const [row] = await tx
      .select()
      .from(r)
      .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
    if (!row) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, row.establishmentId, tx);
    await unSeulGeste(tx, `registre-documents:${row.establishmentId}`);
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

/** Lignes de la liste des pièces (Documents) qui alimentent chaque type de contrôle. */
const CONTROL_BY_CHECKLIST = new Map(
  TOPICS.controle.filter((t) => t.checklistCode).map((t) => [t.checklistCode!, t.code]),
);

/**
 * Contrôles remplis tout seuls depuis Documents : chaque rapport daté (date d'émission) d'une ligne « Sécurité et
 * contrôles », de la dératisation, des analyses ou de la catégorie « Contrôles réglementaires » devient une ligne du
 * registre. Le rapport de l'année suivante remplace le fichier du même document : il ajoute une ligne et garde l'ancienne.
 * Une date ou un organisme corrigé dans Documents corrige la ligne. Une ligne annulée ne revient que si la date change.
 * Un contrôle déjà noté à la main à la même date reçoit son rapport : une seule ligne par passage (C06-054). Ce que le document
 * ne dit pas (organisme, date d'expiration) n'efface jamais ce qui a été noté.
 * Renvoie le nombre de lignes créées ou corrigées.
 */
export async function syncControlsFromDocuments(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
): Promise<number> {
  assertPermission(ctx, "compliance.manage");
  return syncControls(ctx, establishmentId, dbx, today);
}

/**
 * Rapport déposé ou redaté : sa ligne s'écrit tout de suite, sans attendre l'ouverture du registre. Sinon l'accueil et la
 * cloche annonçaient encore « à refaire » un contrôle dont le nouveau rapport venait d'être rangé (C06-136).
 */
export async function noteDepositedControls(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  /** Le document juste avant sa correction. */
  before?: DocumentBefore,
): Promise<number> {
  assertPermission(ctx, "documents.manage");
  return syncControls(ctx, establishmentId, dbx, todayParis(), before);
}

/** Ce que disait un document avant d'être corrigé : la ligne du registre l'avait repris. */
export type DocumentBefore = { documentId: string; party: string | null; expiresOn: string | null };

async function syncControls(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB,
  today: string,
  before?: DocumentBefore,
): Promise<number> {
  await requireEstablishment(ctx, establishmentId, dbx);
  const bd = schema.businessDocuments;
  const docs = await dbx
    .select({
      id: bd.id,
      title: bd.title,
      category: bd.category,
      checklistCode: bd.checklistCode,
      party: bd.party,
      issuedOn: bd.issuedOn,
      expiresOn: bd.expiresOn,
      fileVersion: bd.fileVersion,
    })
    .from(bd)
    .where(
      and(
        eq(bd.organizationId, ctx.organizationId),
        eq(bd.establishmentId, establishmentId),
        isNotNull(bd.issuedOn),
        // Un contrôle daté du futur est une faute de frappe : il rendrait le contrôle « À jour » à tort (C06-073).
        lte(bd.issuedOn, today),
        or(
          eq(bd.category, "controle"),
          inArray(
            bd.checklistCode,
            [...CONTROL_BY_CHECKLIST.keys()].flatMap((c) => [c, `${SERIES_PREFIX}${c}`]),
          ),
        ),
      ),
    );
  if (!docs.length) return 0;
  const r = schema.registerEntries;
  // Le registre d'accessibilité n'est pas un contrôle daté : il reste dans Documents.
  const wanted = docs
    // Un rapport « ajouté à côté » (code en série) est le même contrôle que le premier (C06-072).
    .map((d) => ({ ...d, code: baseCode(d.checklistCode) }))
    .filter((d) => d.code !== "accessibilite" && d.code !== "registre_securite")
    .map((d) => {
      const topic = (d.code && CONTROL_BY_CHECKLIST.get(d.code)) || "autre";
      const performedOn = d.issuedOn!;
      return {
        documentId: d.id,
        version: d.fileVersion ?? 1,
        /** Valeurs déduites, pas lues dans le document. */
        guessed: { organism: !d.party, nextDueOn: !(d.expiresOn && d.expiresOn >= performedOn) },
        line: {
          topic,
          title: topic === "autre" ? d.title : topicOf("controle", topic)!.label,
          organism: d.party,
          performedOn,
          nextDueOn:
            d.expiresOn && d.expiresOn >= performedOn ? d.expiresOn : proposedNextDue("controle", topic, performedOn),
        },
      };
    });
  // Échéance ou organisme effacé du document : la ligne le tenait de lui et ne se corrige nulle part ailleurs. Une date mal tapée
  // puis effacée restait rappelée pour toujours (C06-374).
  const erased = (w: (typeof wanted)[number], k: "organism" | "nextDueOn", value: string | null) =>
    w.guessed[k] &&
    !!value &&
    before?.documentId === w.documentId &&
    value === (k === "organism" ? before.party : before.expiresOn);
  // Date du rapport corrigée : l'organisme et la prochaine date notés à la main restent, le document ne les dit pas (C06-340).
  const redated = (w: (typeof wanted)[number], last: (typeof wanted)[number]["line"]) => {
    const { line, guessed } = w;
    const chosen = last.nextDueOn !== proposedNextDue("controle", last.topic, last.performedOn);
    const kept =
      guessed.nextDueOn &&
      chosen &&
      last.nextDueOn &&
      last.nextDueOn >= line.performedOn &&
      !erased(w, "nextDueOn", last.nextDueOn);
    return {
      ...line,
      organism: guessed.organism && !erased(w, "organism", last.organism) ? last.organism : line.organism,
      nextDueOn: kept ? last.nextDueOn : line.nextDueOn,
    };
  };
  const read = async (tx: Pick<DB, "select">) => {
    const rows = await tx
      .select({
        id: r.id,
        ref: r.sourceRef,
        topic: r.topic,
        title: r.title,
        organism: r.organism,
        performedOn: r.performedOn,
        nextDueOn: r.nextDueOn,
        result: r.result,
        observations: r.observations,
        cancelledAt: r.cancelledAt,
      })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          eq(r.kind, "controle"),
          eq(r.source, "document"),
          isNotNull(r.sourceRef),
        ),
      )
      .orderBy(desc(r.performedOn), desc(r.createdAt));
    // Référence : « document », puis « document#version du fichier#date » pour chaque ligne suivante du même document.
    const byDocument = new Map<string, ((typeof rows)[number] & { version: number })[]>();
    for (const x of rows) {
      const [id, version] = x.ref!.split("#") as [string, string | undefined];
      const l = byDocument.get(id) ?? [];
      l.push({ ...x, version: Number(version ?? 1) });
      byDocument.set(id, l);
    }
    return wanted.flatMap((w) => {
      const { line } = w;
      const lines = byDocument.get(w.documentId) ?? [];
      if (!lines.length) return { ...w, ref: w.documentId, fix: null };
      const same = lines.find((x) => x.performedOn === line.performedOn);
      if (same) {
        const kept = {
          ...line,
          organism: w.guessed.organism && !erased(w, "organism", same.organism) ? same.organism : line.organism,
          // Ligne rangée jusque-là sous le mauvais contrôle : elle n'avait pas d'échéance proposée.
          nextDueOn:
            w.guessed.nextDueOn &&
            (same.nextDueOn || same.topic === line.topic) &&
            !erased(w, "nextDueOn", same.nextDueOn)
              ? same.nextDueOn
              : line.nextDueOn,
        };
        const changed = (Object.keys(kept) as (keyof typeof kept)[]).some((k) => same[k] !== kept[k]);
        return changed && !same.cancelledAt ? { ...w, line: kept, ref: null, fix: same } : [];
      }
      const last = lines.find((x) => !x.cancelledAt);
      const renewed = !last || (w.version > last.version && line.performedOn > last.performedOn);
      return renewed
        ? { ...w, ref: `${w.documentId}#${w.version}#${line.performedOn}`, fix: null }
        : { ...w, line: redated(w, last), ref: null, fix: last };
    });
  };
  if (!(await read(dbx)).length) return 0;
  return dbx.transaction(async (tx) => {
    // Deux pages ouvertes en même temps : la seconde relit après la première.
    await unSeulGeste(tx, `registre-documents:${establishmentId}`);
    let created = 0;
    const fixed: { id: string; before: string; after: string }[] = [];
    const joined: string[] = [];
    const typedThatDay = async (line: { topic: string; title: string; performedOn: string }) =>
      (
        await tx
          .select()
          .from(r)
          .where(
            and(
              eq(r.organizationId, ctx.organizationId),
              eq(r.establishmentId, establishmentId),
              eq(r.kind, "controle"),
              eq(r.topic, line.topic),
              eq(r.performedOn, line.performedOn),
              eq(r.source, "saisie"),
              isNull(r.documentId),
              isNull(r.cancelledAt),
            ),
          )
          .orderBy(desc(r.createdAt))
      ).find((x) => topicKey(x) === topicKey(line));
    for (const { documentId, line, ref, fix, guessed } of await read(tx)) {
      const typed = await typedThatDay(line);
      if (fix) {
        await tx.update(r).set(line).where(eq(r.id, fix.id));
        fixed.push({ id: fix.id, before: fix.performedOn, after: line.performedOn });
        // La date corrigée est celle d'un passage déjà noté à la main : une seule ligne, comme au dépôt (C06-341).
        if (typed && !fix.result && fix.performedOn !== line.performedOn) {
          await tx
            .update(r)
            .set({
              organism: guessed.organism ? (typed.organism ?? line.organism) : line.organism,
              nextDueOn: guessed.nextDueOn ? typed.nextDueOn : line.nextDueOn,
              result: typed.result,
              observations: [fix.observations, typed.observations].filter(Boolean).join("\n") || null,
            })
            .where(eq(r.id, fix.id));
          await tx
            .update(r)
            .set({
              cancelledAt: new Date(),
              cancelledBy: ctx.userId,
              cancelReason: "Réuni avec le rapport du même jour",
            })
            .where(eq(r.id, typed.id));
          joined.push(typed.id);
        }
        continue;
      }
      if (typed) {
        await tx
          .update(r)
          .set({
            documentId,
            source: "document",
            sourceRef: ref,
            organism: guessed.organism ? typed.organism : line.organism,
            nextDueOn: guessed.nextDueOn ? typed.nextDueOn : line.nextDueOn,
          })
          .where(eq(r.id, typed.id));
        joined.push(typed.id);
        continue;
      }
      const ins = await tx
        .insert(r)
        .values({
          ...line,
          organizationId: ctx.organizationId,
          establishmentId,
          kind: "controle",
          documentId,
          source: "document",
          sourceRef: ref,
          createdBy: ctx.userId,
        })
        .onConflictDoNothing()
        .returning({ id: r.id });
      created += ins.length;
    }
    if (created || fixed.length || joined.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "register.sync_documents",
        entityType: "establishment",
        entityId: establishmentId,
        after: { created, ...(fixed.length ? { fixed } : {}), ...(joined.length ? { joined } : {}) },
      });
    return created + fixed.length + joined.length;
  });
}

/**
 * Un document archivé laisse sa ligne au registre : le contrôle a bien eu lieu. Rangé par erreur, il y resterait « À jour »
 * sans que personne le sache : l'archivage le dit (C06-137).
 */
export async function hasRegisterLine(ctx: AccessContext, documentId: string, dbx: DB = defaultDb): Promise<boolean> {
  assertPermission(ctx, "documents.manage");
  if (!isUuid(documentId)) return false;
  const r = schema.registerEntries;
  const [line] = await dbx
    .select({ establishmentId: r.establishmentId })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.documentId, documentId),
        eq(r.kind, "controle"),
        isNull(r.cancelledAt),
      ),
    )
    .limit(1);
  if (!line) return false;
  await requireEstablishment(ctx, line.establishmentId, dbx);
  return true;
}

const creator = alias(schema.users, "creator");

/** Lignes d'un registre (annulées comprises, en fin de liste) et dernière réalisation par type. */
export async function listRegister(
  ctx: AccessContext,
  establishmentId: string,
  kind: RegisterKind,
  today: string,
  dbx: DB = defaultDb,
  limit = 1000,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (kind === "controle" && hasPermission(ctx, "compliance.manage"))
    await syncControlsFromDocuments(ctx, establishmentId, dbx, today);
  const r = schema.registerEntries,
    e = schema.employees,
    s = schema.suppliers,
    bd = schema.businessDocuments;
  const rows = await dbx
    .select({
      id: r.id,
      topic: r.topic,
      title: r.title,
      organism: r.organism,
      performedOn: r.performedOn,
      nextDueOn: r.nextDueOn,
      quantity: r.quantity,
      size: r.size,
      result: r.result,
      participants: r.participants,
      durationMinutes: r.durationMinutes,
      observations: r.observations,
      source: r.source,
      sourceRef: r.sourceRef,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      createdAt: r.createdAt,
      employeeId: r.employeeId,
      employeeName: sql<
        string | null
      >`CASE WHEN ${e.id} IS NULL THEN NULL ELSE ${e.firstName} || ' ' || ${e.lastName} END`,
      supplierId: r.supplierId,
      supplierName: s.name,
      documentId: r.documentId,
      documentTitle: bd.title,
      documentSensitivity: bd.sensitivity,
      documentFile: sql<boolean>`${bd.fileName} IS NOT NULL`,
      by: creator.displayName,
    })
    .from(r)
    .leftJoin(e, eq(e.id, r.employeeId))
    .leftJoin(s, eq(s.id, r.supplierId))
    .leftJoin(bd, eq(bd.id, r.documentId))
    .innerJoin(creator, eq(creator.id, r.createdBy))
    .where(and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, establishmentId), eq(r.kind, kind)))
    .orderBy(sql`${r.cancelledAt} IS NOT NULL`, desc(r.performedOn), desc(r.createdAt))
    .limit(limit);
  const entries = rows.map(({ sourceRef, ...x }) => ({
    ...x,
    typed: isTyped({ ...x, sourceRef }),
    documentReadable: !!x.documentId && canReadSensitivity(ctx, x.documentSensitivity ?? "normal"),
  }));
  const active = entries.filter((x) => !x.cancelledAt);
  const expected =
    kind === "exercice_incendie"
      ? ["evacuation"]
      : kind === "controle"
        ? TOPICS.controle.filter((t) => t.months && t.checklistCode).map((t) => t.code)
        : [];
  return {
    entries,
    latest: kind === "epi" || kind === "vigilance" ? [] : latestByTopic(kind, active, expected, today),
  };
}

/**
 * Attestations de vigilance : fournisseurs dont les achats HT des 12 derniers mois (factures moins avoirs, toutes les
 * entreprises de l'organisation) atteignent le seuil, avec l'état de leur dernière attestation URSSAF.
 */
export async function vigilanceOverview(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const pi = schema.purchaseInvoices,
    s = schema.suppliers,
    r = schema.registerEntries;
  const since = addMonthsClamped(today, -12);
  const totals = await dbx
    .select({
      supplierId: pi.supplierId,
      name: s.name,
      siret: s.siret,
      totalHt: sql<string>`coalesce(sum(CASE WHEN ${pi.kind} = 'credit_note' THEN -${pi.totalHt} ELSE ${pi.totalHt} END), 0)::text`,
      invoices: sql<number>`count(*)::int`,
    })
    .from(pi)
    .innerJoin(s, eq(s.id, pi.supplierId))
    .where(
      and(
        eq(pi.organizationId, ctx.organizationId),
        eq(pi.establishmentId, establishmentId),
        isNull(pi.cancelledAt),
        gte(pi.invoiceDate, since),
        isNull(s.archivedAt),
        isNull(s.deletedAt),
      ),
    )
    .groupBy(pi.supplierId, s.name, s.siret);
  const attests = await dbx
    .select({
      id: r.id,
      supplierId: r.supplierId,
      establishmentId: r.establishmentId,
      name: s.name,
      siret: s.siret,
      performedOn: r.performedOn,
      nextDueOn: r.nextDueOn,
      documentId: r.documentId,
    })
    .from(r)
    .innerJoin(s, eq(s.id, r.supplierId))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.kind, "vigilance"),
        eq(r.topic, "urssaf"),
        isNull(r.cancelledAt),
        isNull(s.archivedAt),
        isNull(s.deletedAt),
      ),
    )
    .orderBy(desc(r.performedOn), desc(r.createdAt));
  const latest = new Map<string, (typeof attests)[number]>();
  for (const a of attests) if (a.supplierId && !latest.has(a.supplierId)) latest.set(a.supplierId, a);
  // Une attestation demandée avant la première facture restait invisible : le prestataire est suivi dès qu'elle est notée ici.
  const billed = new Set(totals.map((t) => t.supplierId));
  // Suivi ici, il le reste quand l'attestation suivante est notée dans un autre établissement (C06-147).
  const followed = new Set(attests.filter((a) => a.establishmentId === establishmentId).map((a) => a.supplierId));
  const early = [...latest.values()]
    .filter((a) => followed.has(a.supplierId) && !billed.has(a.supplierId!))
    .map((a) => ({ supplierId: a.supplierId!, name: a.name, siret: a.siret, totalHt: "0", invoices: 0 }));
  const rows = [...totals, ...early]
    .map((t) => ({
      ...t,
      totalHt: Money.of(t.totalHt).toFixed(),
      concerned: vigilanceConcerned(t.totalHt),
      attestation: latest.get(t.supplierId) ?? null,
    }))
    .filter((t) => t.concerned || t.attestation)
    .map((t) => ({ ...t, ...vigilanceState(t.attestation, today) }))
    .sort((a, b) => Number(b.concerned) - Number(a.concerned) || Money.of(b.totalHt).compare(Money.of(a.totalHt)));
  return { since, rows };
}

/** Synthèse par établissement pour la page Conformité et les alertes. */
export async function registersSummary(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  const out = new Map<
    string,
    {
      fireDrill: { state: string; lastOn: string | null; days: number | null };
      controlsLate: string[];
      controlsSoon: string[];
      vigilanceMissing: string[];
    }
  >();
  if (!hasPermission(ctx, "compliance.view")) return out;
  for (const id of establishmentIds) {
    const fire = await listRegister(ctx, id, "exercice_incendie", today, dbx);
    const ctrl = await listRegister(ctx, id, "controle", today, dbx);
    const vig = await vigilanceOverview(ctx, id, today, dbx);
    const evac = fire.latest.find((l) => l.topic === "evacuation");
    const label = (t: string) => topicOf("controle", t)?.label ?? t;
    out.set(id, {
      fireDrill: { state: evac?.state ?? "never", lastOn: evac?.last?.performedOn ?? null, days: evac?.days ?? null },
      controlsLate: ctrl.latest.filter((l) => l.state === "expired" && l.last).map((l) => label(l.topic)),
      controlsSoon: ctrl.latest.filter((l) => l.state === "soon").map((l) => label(l.topic)),
      vigilanceMissing: vig.rows
        .filter((v) => v.concerned && (v.state === "manquante" || v.state === "echue"))
        .map((v) => v.name),
    });
  }
  return out;
}
