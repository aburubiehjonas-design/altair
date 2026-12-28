/**
 * Prélèvements laboratoire (v0.252, demande du porteur) : contrat du laboratoire, registre des passages (date, prélèvements,
 * résultat) et documents (contrat, rapport ou dossier du passage), sur le modèle des nuisibles.
 * Un passage n'est jamais effacé : il s'annule avec un motif ; seul le résultat se complète quand le rapport arrive.
 */
import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { HaccpError } from "@/lib/haccp/errors";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { REGISTRE_LABO_JOURS, nextContractVisit, passageTropAncien } from "@/lib/haccp/contrat-passages";
import { todayParis } from "@/lib/web/scope";
import { anneeDouteuse } from "@/lib/format/date-lointaine";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";

const C = schema.labContracts,
  V = schema.labVisits,
  D = schema.labDocuments;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDay = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const MAX_LAB_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_LAB_DOCS = 20;
const DOC_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

export const LAB_RESULTS = [
  { code: "en_attente", label: "Résultat attendu" },
  { code: "conforme", label: "Conforme" },
  { code: "non_conforme", label: "Non conforme" },
] as const;
export type LabResult = (typeof LAB_RESULTS)[number]["code"];
export const labResultLabel = (c: string) => LAB_RESULTS.find((r) => r.code === c)?.label ?? c;
const resultEnum = z.enum(["en_attente", "conforme", "non_conforme"], { message: "Résultat invalide" });

export const labContractSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    providerName: z.string().trim().min(2, "Nom du laboratoire obligatoire").max(160),
    contactPhone: optText(40),
    contactEmail: z
      .string()
      .trim()
      .max(160)
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine(
        (v) => v === null || estAdresseMail(v, 160),
        "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
      ),
    startsOn: optDay,
    endsOn: optDay,
    visitsPerYear: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ? Number(v) : null))
      .refine(
        (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 52),
        "Nombre de passages par an : entre 1 et 52",
      ),
    notes: optText(1000),
  })
  .refine((c) => !c.startsOn || !c.endsOn || c.startsOn <= c.endsOn, {
    message: "La fin du contrat précède son début",
    path: ["endsOn"],
  })
  .superRefine((c, zc) => {
    for (const path of ["startsOn", "endsOn"] as const) {
      const message = c[path] ? anneeDouteuse(c[path], todayParis()) : null;
      if (message) zc.addIssue({ code: "custom", message, path: [path] });
    }
  });

const CONTRAT_REMPLACE = "Ce contrat a été remplacé depuis. Rouvrez la page.";

/** Contrat en cours d'un restaurant : un deuxième contrat le range, la personne doit le savoir avant (C12-058). */
export async function activeLabContractId(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)));
  return row?.id ?? "";
}

/** Crée ou modifie le contrat (un seul actif par établissement : le précédent est archivé). */
export async function saveLabContract(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof labContractSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = labContractSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select()
        .from(C)
        .where(
          and(eq(C.id, id), eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, data.establishmentId)),
        );
      if (!before) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
      // Écran resté ouvert pendant un changement de prestataire : la modification partait dans l'ancien contrat, sans le dire.
      if (before.archivedAt) throw new HaccpError(CONTRAT_REMPLACE);
      const [after] = await tx
        .update(C)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(C.id, id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "lab_contract.update",
        entityType: "lab_contract",
        entityId: id,
        before,
        after: after!,
      });
      return after!;
    }
    // C01-200 : deux nouveaux contrats au même instant restaient tous les deux actifs, avec des rappels en double.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`lab_contract:${data.establishmentId}`}))`);
    await tx
      .update(C)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.establishmentId, data.establishmentId),
          isNull(C.archivedAt),
        ),
      );
    const [row] = await tx
      .insert(C)
      .values({ ...data, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lab_contract.create",
      entityType: "lab_contract",
      entityId: row!.id,
      after: row!,
    });
    return row!;
  });
}

export const labVisitSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  visitOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date du passage obligatoire")
    .refine(isCalendarDay, "Date du passage obligatoire"),
  technicianName: optText(120),
  samples: optText(2000),
  result: z
    .union([resultEnum, z.literal(""), z.null()])
    .optional()
    .transform((v) => v || "en_attente"),
  resultNote: optText(2000),
});

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Analyse non conforme : un écart au registre, responsables et direction prévenus. Vaut aussi quand le résultat est connu
 * dès la saisie du passage (C01-075). Un écart encore ouvert suffit ; s'il a été clos entre-temps, un nouveau s'ouvre (C01-076).
 */
async function openForResultTx(tx: Tx, ctx: AccessContext, v: typeof V.$inferSelect) {
  const CA = schema.haccpCorrectiveActions;
  const known = await tx
    .select({ closedAt: CA.closedAt })
    .from(CA)
    .where(and(eq(CA.organizationId, ctx.organizationId), eq(CA.source, "laboratoire"), eq(CA.sourceId, v.id)));
  if (!known.some((x) => !x.closedAt))
    await openCorrectiveActionTx(tx, {
      organizationId: ctx.organizationId,
      establishmentId: v.establishmentId,
      source: "laboratoire",
      sourceId: v.id,
      dedupKey: known.length ? `labo:${v.id}#${known.length + 1}` : `labo:${v.id}`,
      title: `Analyse du laboratoire non conforme (prélèvement du ${v.visitOn.split("-").reverse().join("/")})`,
      detail: `${phraseTapee(v.resultNote ?? "Voir le rapport du laboratoire.")} Prélevé : ${phraseTapee(v.samples ?? "—")} Retirer les produits concernés, refaire le nettoyage visé et demander une nouvelle analyse.`,
      createdBy: ctx.userId,
    });
  const who = [
    ...new Set([
      ...(await membersWith(tx, ctx.organizationId, "haccp.manage", v.establishmentId, ctx.userId)),
      ...(await membersWith(tx, ctx.organizationId, "members.manage", v.establishmentId, ctx.userId)),
    ]),
  ];
  const r = await dispatchNotification(tx, ctx.organizationId, who, {
    category: "hygiene",
    kind: "ecart_ouvert",
    title: `Analyse du laboratoire non conforme (prélèvement du ${v.visitOn.split("-").reverse().join("/")})`,
    body: (v.resultNote ?? v.samples ?? "Voir le rapport du laboratoire.").slice(0, 300),
    href: `/haccp/actions-correctives?e=${v.establishmentId}`,
    // Deux analyses non conformes au même motif : deux alertes, pas un doublon (C16-209).
    sansDoublon: true,
  });
  return reachedSomeone(r);
}

export async function recordLabVisit(
  ctx: AccessContext,
  input: z.input<typeof labVisitSchema>,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = labVisitSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if (data.visitOn > parisDay(now)) throw new HaccpError("Le passage ne peut pas être dans le futur.");
  const ancien = passageTropAncien(data.visitOn, addDays(parisDay(now), -REGISTRE_LABO_JOURS));
  if (ancien) throw new HaccpError(ancien);
  const [contract] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, data.establishmentId), isNull(C.archivedAt)),
    );
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(V)
      .values({
        ...data,
        result: data.result as LabResult,
        organizationId: ctx.organizationId,
        contractId: contract?.id ?? null,
        recordedBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lab_visit.create",
      entityType: "lab_visit",
      entityId: row!.id,
      after: row!,
    });
    const told = row!.result === "non_conforme" ? await openForResultTx(tx, ctx, row!) : undefined;
    return { ...row!, told };
  });
}

async function loadVisit(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  const [v] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.establishmentId, dbx);
  if (v.cancelledAt) throw new HaccpError("Ce passage est annulé.");
  return v;
}

/**
 * Résultat reçu du laboratoire. Un résultat déjà rendu (conforme ou non conforme) ne change ensuite que par un
 * responsable HACCP, avec un motif (HX-04, garde base). Un résultat non conforme ouvre un écart au registre et
 * prévient les responsables et la direction.
 */
export async function setLabResult(
  ctx: AccessContext,
  visitId: string,
  input: { result: string; resultNote?: string | null; correctionReason?: string | null },
  dbx: DB = defaultDb,
): Promise<{ suite: "inchange" | "en_attente" | "rendu"; told?: boolean }> {
  assertPermission(ctx, "haccp.record");
  const v = await loadVisit(ctx, visitId, dbx);
  const result = resultEnum.parse(input.result);
  const resultNote = optText(2000).parse(input.resultNote);
  // Le commentaire fait partie du résultat rendu : il se vidait sans droit ni motif (C01-151).
  const changing = v.result !== "en_attente" && (result !== v.result || resultNote !== v.resultNote);
  const reason = (input.correctionReason ?? "").trim();
  // C01-348 : rien n'a bougé, rien ne s'écrit et l'écran ne dit pas « Résultat enregistré ».
  if (result === v.result && resultNote === v.resultNote) return { suite: "inchange" };
  if (changing) {
    if (!hasPermission(ctx, "haccp.manage"))
      throw new HaccpError("Résultat déjà rendu : seul un responsable HACCP peut le corriger, avec un motif.");
    if (reason.length < 10)
      throw new HaccpError(
        "Résultat déjà rendu : indiquez le motif de la correction (ex. erreur de saisie, rapport rectifié).",
      );
  }
  return dbx.transaction(async (tx) => {
    // C01-198 : deux personnes rendent le résultat en même temps ; la seconde effaçait le premier sans motif.
    const [cur] = await tx
      .select({ result: V.result, resultNote: V.resultNote, cancelledAt: V.cancelledAt })
      .from(V)
      .where(eq(V.id, v.id))
      .for("update");
    if (!cur || cur.cancelledAt || cur.result !== v.result || cur.resultNote !== v.resultNote)
      throw new HaccpError("Un collègue vient de modifier ce passage : rouvrez la page pour voir son résultat.");
    await tx
      .update(V)
      .set({ result, resultNote, ...(changing ? { resultCorrectionReason: reason.slice(0, 500) } : {}) })
      .where(eq(V.id, v.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: changing ? "lab_visit.result_correct" : "lab_visit.result",
      entityType: "lab_visit",
      entityId: v.id,
      before: { result: v.result, resultNote: v.resultNote },
      after: { result, resultNote, ...(changing ? { correctionReason: reason } : {}) },
    });
    if (result === "non_conforme" && v.result !== "non_conforme") {
      return { suite: "rendu", told: await openForResultTx(tx, ctx, { ...v, resultNote }) };
    }
    return { suite: result === "en_attente" ? "en_attente" : "rendu" };
  });
}

export async function cancelLabVisit(ctx: AccessContext, visitId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  const v = await loadVisit(ctx, visitId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(V)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(V.id, v.id), isNull(V.cancelledAt)))
      .returning({ id: V.id });
    if (!done) throw new HaccpError("Passage déjà annulé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lab_visit.cancel",
      entityType: "lab_visit",
      entityId: v.id,
      after: { cancelReason: why },
    });
    await closeForCancelledSourceTx(tx, ctx, { source: "laboratoire", sourceIds: [v.id], why });
  });
}

// ---------- Documents : contrat du laboratoire, rapport ou dossier du passage ----------

export type LabDocKind = "contrat" | "rapport";
export type LabDocFile = { bytes: Uint8Array; name?: string | null };
export type LabDoc = { id: string; mime: string; name: string | null };

async function docTarget(ctx: AccessContext, kind: LabDocKind, id: string, dbx: DB) {
  assertPermission(ctx, kind === "contrat" ? "haccp.manage" : "haccp.record");
  if (kind === "contrat") {
    if (!isUuid(id)) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
    const [c] = await dbx
      .select({ est: C.establishmentId })
      .from(C)
      .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
    if (!c) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, c.est, dbx);
    return { establishmentId: c.est, contractId: id, visitId: null };
  }
  const v = await loadVisit(ctx, id, dbx);
  return { establishmentId: v.establishmentId, contractId: null, visitId: id };
}

/** Tour 143 : passage annulé par un collègue pendant l'envoi. Relu sous verrou : le fichier y serait parti sans être revu. */
async function lockDocTarget(tx: Pick<DB, "select">, t: { contractId: string | null; visitId: string | null }) {
  // Le verrou du contrat compte aussi : deux envois à la fois dépassaient le nombre de fichiers permis.
  if (t.contractId) {
    const [c] = await tx.select({ archivedAt: C.archivedAt }).from(C).where(eq(C.id, t.contractId)).for("update");
    // C01-403 : page restée ouverte pendant un changement de prestataire, le fichier partait dans l'ancien contrat.
    if (!c || c.archivedAt) throw new HaccpError(CONTRAT_REMPLACE);
    return;
  }
  const [v] = await tx.select({ cancelledAt: V.cancelledAt }).from(V).where(eq(V.id, t.visitId!)).for("update");
  if (!v || v.cancelledAt)
    throw new HaccpError("Un collègue vient d'annuler ce passage : le fichier n'est pas enregistré. Rouvrez la page.");
}

/** Fichiers relus avant toute écriture : un refus après l'enregistrement ferait saisir le passage deux fois (C01-077). */
export function checkLabFiles(files: LabDocFile[]) {
  const list = files.filter((f) => f.bytes.length > 0);
  if (!list.length) throw new HaccpError("Choisissez au moins un fichier.");
  if (list.length > MAX_LAB_DOCS) throw new HaccpError(`${MAX_LAB_DOCS} fichiers au maximum.`);
  return list.map((f) => {
    if (f.bytes.length > MAX_LAB_FILE_BYTES) throw new HaccpError("Fichier trop lourd : 5 Mo au maximum.");
    const mime = sniffMime(f.bytes);
    if (!mime || !DOC_MIME.includes(mime)) throw new HaccpError("Photo (JPEG, PNG, WebP) ou PDF seulement.");
    return { ...f, mime };
  });
}

/** Joindre des fichiers (photo ou PDF, 5 Mo chacun ; type lu dans le fichier). */
export async function addLabDocuments(
  ctx: AccessContext,
  kind: LabDocKind,
  targetId: string,
  files: LabDocFile[],
  dbx: DB = defaultDb,
) {
  const t = await docTarget(ctx, kind, targetId, dbx);
  const checked = checkLabFiles(files);
  return dbx.transaction(async (tx) => {
    await lockDocTarget(tx, t);
    const owner = kind === "contrat" ? eq(D.contractId, targetId) : eq(D.visitId, targetId);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(D)
      .where(and(eq(D.organizationId, ctx.organizationId), owner, isNull(D.removedAt)))) as [{ n: number }];
    if (n + checked.length > MAX_LAB_DOCS) throw new HaccpError(`${MAX_LAB_DOCS} fichiers au maximum (déjà ${n}).`);
    const rows = await tx
      .insert(D)
      .values(
        checked.map((f) => ({
          organizationId: ctx.organizationId,
          establishmentId: t.establishmentId,
          kind,
          contractId: t.contractId,
          visitId: t.visitId,
          fileName: f.name?.trim().slice(0, 160) || null,
          data: Buffer.from(f.bytes),
          mime: f.mime,
          size: f.bytes.length,
          addedBy: ctx.userId,
        })),
      )
      .returning({ id: D.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lab_doc.add",
      entityType: kind === "contrat" ? "lab_contract" : "lab_visit",
      entityId: targetId,
      after: { kind, documents: rows.map((r) => r.id) },
    });
    return rows;
  });
}

/** Retirer un document : masqué, gardé en base (qui, quand). */
export async function removeLabDocument(ctx: AccessContext, docId: string, dbx: DB = defaultDb) {
  if (!isUuid(docId)) throw new HaccpError("Document introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select({ id: D.id, kind: D.kind, contractId: D.contractId, visitId: D.visitId, removedAt: D.removedAt })
    .from(D)
    .where(and(eq(D.id, docId), eq(D.organizationId, ctx.organizationId)));
  if (!d) throw new HaccpError("Document introuvable.", { code: "introuvable" });
  const kind = d.kind as LabDocKind;
  await docTarget(ctx, kind, (d.contractId ?? d.visitId)!, dbx);
  if (d.removedAt) return;
  await dbx.transaction(async (tx) => {
    await tx
      .update(D)
      .set({ removedAt: new Date(), removedBy: ctx.userId })
      .where(and(eq(D.id, d.id), isNull(D.removedAt)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "lab_doc.remove",
      entityType: kind === "contrat" ? "lab_contract" : "lab_visit",
      entityId: (d.contractId ?? d.visitId)!,
      before: { document: d.id },
    });
  });
}

export async function readLabDocument(ctx: AccessContext, docId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(docId)) return null;
  const [d] = await dbx
    .select({ est: D.establishmentId, data: D.data, mime: D.mime, name: D.fileName })
    .from(D)
    .where(and(eq(D.id, docId), eq(D.organizationId, ctx.organizationId)));
  if (!d) return null;
  await requireEstablishment(ctx, d.est, dbx);
  return { bytes: d.data, mime: d.mime, name: d.name };
}

export { nextContractVisit as nextLabVisitDue } from "@/lib/haccp/contrat-passages";

export async function labOverview(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)))
    .orderBy(desc(C.createdAt))
    .limit(1);
  const today = parisDay(now);
  const visits = await dbx
    .select({ v: V, by: schema.users.displayName })
    .from(V)
    .innerJoin(schema.users, eq(schema.users.id, V.recordedBy))
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, establishmentId),
        gte(V.visitOn, addDays(today, -REGISTRE_LABO_JOURS)),
      ),
    )
    .orderBy(desc(V.visitOn), desc(V.createdAt));
  const former = await dbx
    .select({
      id: C.id,
      providerName: C.providerName,
      startsOn: C.startsOn,
      endsOn: C.endsOn,
      archivedAt: C.archivedAt,
    })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNotNull(C.archivedAt)),
    )
    .orderBy(desc(C.archivedAt));
  const ids = visits.map((x) => x.v.id),
    contractIds = [...(c ? [c.id] : []), ...former.map((x) => x.id)];
  const docs =
    contractIds.length || ids.length
      ? await dbx
          .select({ id: D.id, contractId: D.contractId, visitId: D.visitId, mime: D.mime, name: D.fileName })
          .from(D)
          .where(
            and(
              eq(D.organizationId, ctx.organizationId),
              isNull(D.removedAt),
              or(
                contractIds.length ? inArray(D.contractId, contractIds) : sql`false`,
                ids.length ? inArray(D.visitId, ids) : sql`false`,
              ),
            ),
          )
          .orderBy(asc(D.createdAt), asc(D.id))
      : [];
  const by = new Map<string, LabDoc[]>();
  for (const d of docs) {
    const k = (d.contractId ?? d.visitId)!;
    by.set(k, [...(by.get(k) ?? []), { id: d.id, mime: d.mime, name: d.name }]);
  }
  const live = visits.filter((x) => !x.v.cancelledAt);
  const due = c ? nextContractVisit(live[0]?.v.visitOn ?? null, c.startsOn, c.visitsPerYear) : null;
  return {
    contract: c ? { ...c, documents: by.get(c.id) ?? [] } : null,
    formerContracts: former.map((x) => ({ ...x, documents: by.get(x.id) ?? [] })),
    visits: visits.map(({ v, by: name }) => ({ ...v, recordedByName: name, documents: by.get(v.id) ?? [] })),
    nextDue: due,
    late: !!due && due < today,
    contractExpired: !!c?.endsOn && c.endsOn < today,
    // C01-055 : prévenir 30 jours avant la fin, pas le lendemain.
    contractEndsSoon: !!c?.endsOn && c.endsOn >= today && c.endsOn <= addDays(today, 30),
    last12: live.filter((x) => x.v.visitOn >= addDays(today, -365)).length,
    nonConform: live.filter((x) => x.v.result === "non_conforme" && x.v.visitOn >= addDays(today, -365)).length,
    pending: live.filter((x) => x.v.result === "en_attente").length,
  };
}
