/**
 * Lutte contre les nuisibles (v0.172) : contrat du prestataire (n° Certibiocide, fréquence des passages, plan des pièges),
 * registre des passages signés par le technicien sur un lien temporaire (7 jours, empreinte seule en base), et suivi :
 * une activité constatée ou un passage en retard ouvre une action corrective HACCP et prévient les responsables.
 * Rien ici n'est une obligation réglementaire chiffrée : la fréquence est celle du contrat (« à valider par un professionnel », K-060).
 */
import { phraseTapee } from "@/lib/haccp/phrase-tapee";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { DrawnSignatureError, parseDrawnSignature } from "@/lib/documents/drawn-signature";
import { hashToken } from "@/lib/services/core/auth";
import { closeForCancelledSourceTx } from "@/lib/services/haccp/haccp-corrective";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { todayParis } from "@/lib/web/scope";
import { anneeDouteuse } from "@/lib/format/date-lointaine";
import { jourParis, isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { motifSaisi } from "@/lib/format/motif";
import { REGISTRE_NUISIBLES_JOURS, nextContractVisit, passageTropAncien } from "@/lib/haccp/contrat-passages";
import { sansFichiers } from "@/lib/db/sans-fichiers";

const C = schema.pestControlContracts,
  V = schema.pestControlVisits,
  CA = schema.haccpCorrectiveActions;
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
const parisDay = (d: Date) => jourParis(d);
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const SIGN_LINK_DAYS = 7;
export const MAX_PLAN_BYTES = 5 * 1024 * 1024;
const PLAN_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

export const PESTS = [
  { code: "rongeurs", label: "Rongeurs (rats, souris)" },
  { code: "blattes", label: "Blattes (cafards)" },
  { code: "mouches", label: "Mouches, insectes volants" },
  { code: "fourmis", label: "Fourmis" },
  { code: "mites", label: "Mites alimentaires" },
  { code: "oiseaux", label: "Oiseaux" },
  { code: "autres", label: "Autres" },
] as const;
export const ACTIVITIES = [
  { code: "aucune", label: "Aucune activité" },
  { code: "faible", label: "Activité faible" },
  { code: "forte", label: "Activité forte" },
] as const;
export const pestLabel = (c: string) => PESTS.find((p) => p.code === c)?.label ?? c;
export const activityLabel = (c: string | null) => ACTIVITIES.find((a) => a.code === c)?.label ?? "Non renseignée";
const pestCodes = PESTS.map((p) => p.code) as unknown as [string, ...string[]];
const activityEnum = z.enum(ACTIVITIES.map((a) => a.code) as unknown as [string, ...string[]], {
  message: "Activité invalide",
});

export const contractSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    providerName: z.string().trim().min(2, "Nom du prestataire obligatoire").max(160),
    certibiocideNumber: optText(60),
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
export async function activePestContractId(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [row] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)));
  return row?.id ?? "";
}

/** Crée ou modifie le contrat (un seul contrat actif par établissement : le précédent est archivé). */
export async function saveContract(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof contractSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const data = contractSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      if (!isUuid(id)) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
      const [before] = await tx
        .select(sansFichiers(C))
        .from(C)
        .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, data.establishmentId)))
        // Tenu : remplacé par un collègue au même instant, il est lu archivé (C12-386).
        .for("update");
      if (!before) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
      // Écran resté ouvert pendant un changement de prestataire : la modification partait dans l'ancien contrat, sans le dire.
      if (before.archivedAt) throw new HaccpError(CONTRAT_REMPLACE);
      const [after] = await tx
        .update(C)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(C.id, id))
        .returning(sansFichiers(C));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "pest_contract.update",
        entityType: "pest_control_contract",
        entityId: id,
        before,
        after: after!,
      });
      return after!;
    }
    // C01-200 : deux nouveaux contrats au même instant restaient tous les deux actifs, avec des rappels en double.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`pest_contract:${data.establishmentId}`}))`);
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
      .returning(sansFichiers(C));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pest_contract.create",
      entityType: "pest_control_contract",
      entityId: row!.id,
      after: row!,
    });
    return row!;
  });
}

/** Plan des pièges (photo ou PDF du prestataire), 5 Mo au plus. */
export async function setTrapPlan(
  ctx: AccessContext,
  contractId: string,
  file: { bytes: Uint8Array; mime: string } | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  if (!isUuid(contractId)) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select({ est: C.establishmentId, archivedAt: C.archivedAt })
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  if (!c) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, c.est, dbx);
  if (c.archivedAt) throw new HaccpError(CONTRAT_REMPLACE);
  if (file) {
    if (!PLAN_MIME.includes(file.mime))
      throw new HaccpError("Plan des pièges : photo (JPEG, PNG, WebP) ou PDF seulement.");
    if (!file.bytes.length || file.bytes.length > MAX_PLAN_BYTES)
      throw new HaccpError("Plan des pièges : 5 Mo au plus.");
  }
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(C)
      .set({
        trapPlan: file ? Buffer.from(file.bytes) : null,
        trapPlanMime: file?.mime ?? null,
        trapPlanSize: file?.bytes.length ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(C.id, contractId), isNull(C.archivedAt)))
      .returning({ id: C.id });
    if (!row) throw new HaccpError(CONTRAT_REMPLACE);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: file ? "pest_contract.plan" : "pest_contract.plan_remove",
      entityType: "pest_control_contract",
      entityId: contractId,
      after: { mime: file?.mime ?? null, size: file?.bytes.length ?? null },
    });
  });
}

export async function readTrapPlan(ctx: AccessContext, contractId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(contractId)) return null;
  const [c] = await dbx
    .select({ est: C.establishmentId, plan: C.trapPlan, mime: C.trapPlanMime })
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  if (!c?.plan || !c.mime) return null;
  await requireEstablishment(ctx, c.est, dbx);
  return { bytes: c.plan, mime: c.mime };
}

// ---------- Documents (v0.249) : contrat du prestataire et bons de passage ----------

const D = schema.pestControlDocuments;
export type PestDocKind = "contrat" | "bon_passage";
/** Fichiers par contrat ou par passage. */
export const MAX_PEST_DOCS = 20;
export type PestDocFile = { bytes: Uint8Array; name?: string | null };

/** Où joindre le document : contrat (droit de gérer l'HACCP) ou passage (droit d'enregistrer), non annulé. */
async function docTarget(ctx: AccessContext, kind: PestDocKind, id: string, dbx: DB) {
  assertPermission(ctx, kind === "contrat" ? "haccp.manage" : "haccp.record");
  if (!isUuid(id))
    throw new HaccpError(kind === "contrat" ? "Contrat introuvable." : "Passage introuvable.", { code: "introuvable" });
  if (kind === "contrat") {
    const [c] = await dbx
      .select({ est: C.establishmentId })
      .from(C)
      .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
    if (!c) throw new HaccpError("Contrat introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, c.est, dbx);
    return { establishmentId: c.est, contractId: id, visitId: null };
  }
  const [v] = await dbx
    .select({ est: V.establishmentId, cancelledAt: V.cancelledAt })
    .from(V)
    .where(and(eq(V.id, id), eq(V.organizationId, ctx.organizationId)));
  if (!v) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.est, dbx);
  if (v.cancelledAt) throw new HaccpError("Ce passage est annulé.");
  return { establishmentId: v.est, contractId: null, visitId: id };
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
export function checkPestFiles(files: PestDocFile[]) {
  const list = files.filter((f) => f.bytes.length > 0);
  if (!list.length) throw new HaccpError("Choisissez au moins un fichier.");
  if (list.length > MAX_PEST_DOCS) throw new HaccpError(`${MAX_PEST_DOCS} fichiers au maximum.`);
  return list.map((f) => {
    if (f.bytes.length > MAX_PLAN_BYTES) throw new HaccpError("Fichier trop lourd : 5 Mo au maximum.");
    const mime = sniffMime(f.bytes);
    if (!mime || !PLAN_MIME.includes(mime)) throw new HaccpError("Photo (JPEG, PNG, WebP) ou PDF seulement.");
    return { ...f, mime };
  });
}

/** Joindre un ou plusieurs fichiers (photo ou PDF, 5 Mo chacun) au contrat ou à un passage. Type lu dans le fichier, pas dans son nom. */
export async function addPestDocuments(
  ctx: AccessContext,
  kind: PestDocKind,
  targetId: string,
  files: PestDocFile[],
  dbx: DB = defaultDb,
) {
  const t = await docTarget(ctx, kind, targetId, dbx);
  const checked = checkPestFiles(files);
  return dbx.transaction(async (tx) => {
    await lockDocTarget(tx, t);
    const owner = kind === "contrat" ? eq(D.contractId, targetId) : eq(D.visitId, targetId);
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(D)
      .where(and(eq(D.organizationId, ctx.organizationId), owner, isNull(D.removedAt)))) as [{ n: number }];
    if (n + checked.length > MAX_PEST_DOCS) throw new HaccpError(`${MAX_PEST_DOCS} fichiers au maximum (déjà ${n}).`);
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
      action: `pest_doc.add`,
      entityType: kind === "contrat" ? "pest_control_contract" : "pest_control_visit",
      entityId: targetId,
      after: { kind, documents: rows.map((r) => r.id) },
    });
    return rows;
  });
}

/** Retirer un document : masqué, gardé en base (qui, quand). */
export async function removePestDocument(ctx: AccessContext, docId: string, dbx: DB = defaultDb) {
  if (!isUuid(docId)) throw new HaccpError("Document introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select({ id: D.id, kind: D.kind, contractId: D.contractId, visitId: D.visitId, removedAt: D.removedAt })
    .from(D)
    .where(and(eq(D.id, docId), eq(D.organizationId, ctx.organizationId)));
  if (!d) throw new HaccpError("Document introuvable.", { code: "introuvable" });
  const kind = d.kind as PestDocKind;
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
      action: "pest_doc.remove",
      entityType: kind === "contrat" ? "pest_control_contract" : "pest_control_visit",
      entityId: (d.contractId ?? d.visitId)!,
      before: { document: d.id },
    });
  });
}

export async function readPestDocument(ctx: AccessContext, docId: string, dbx: DB = defaultDb) {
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

/** Documents visibles, par contrat ou passage. */
async function documentsFor(ctx: AccessContext, contractIds: string[], visitIds: string[], dbx: DB) {
  const rows =
    contractIds.length || visitIds.length
      ? await dbx
          .select({
            id: D.id,
            kind: D.kind,
            contractId: D.contractId,
            visitId: D.visitId,
            mime: D.mime,
            name: D.fileName,
            createdAt: D.createdAt,
          })
          .from(D)
          .where(
            and(
              eq(D.organizationId, ctx.organizationId),
              isNull(D.removedAt),
              contractIds.length && visitIds.length
                ? sql`(${inArray(D.contractId, contractIds)} OR ${inArray(D.visitId, visitIds)})`
                : contractIds.length
                  ? inArray(D.contractId, contractIds)
                  : inArray(D.visitId, visitIds),
            ),
          )
          .orderBy(asc(D.createdAt), asc(D.id))
      : [];
  const by = new Map<string, PestDoc[]>();
  for (const r of rows) {
    const key = (r.contractId ?? r.visitId)!;
    by.set(key, [...(by.get(key) ?? []), { id: r.id, mime: r.mime, name: r.name }]);
  }
  return by;
}
export type PestDoc = { id: string; mime: string; name: string | null };

export const visitSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  visitOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date du passage obligatoire")
    .refine(isCalendarDay, "Date du passage obligatoire"),
  kind: z.enum(["contrat", "curatif"]).default("contrat"),
  technicianName: optText(120),
  activity: z
    .union([activityEnum, z.literal(""), z.null()])
    .optional()
    .transform((v) => v || null),
  pests: z.array(z.enum(pestCodes)).max(PESTS.length).default([]),
  findings: optText(2000),
  actions: optText(2000),
  recommendations: optText(2000),
  products: optText(1000),
});

async function openForActivity(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  v: Omit<typeof V.$inferSelect, "signature">,
  estName: string,
  by: string | null,
  before: Omit<typeof V.$inferSelect, "signature"> | null = null,
) {
  if (!v.activity || v.activity === "aucune") return null;
  // C01-084 : l'équipe avait noté une activité faible, le technicien constate une activité forte en signant. L'écart déjà
  // ouvert (ou déjà clos) disait « faible » et personne n'était prévenu : l'aggravation ouvre le sien.
  const worse = !!before && before.activity === "faible" && v.activity === "forte";
  if (v.correctiveActionId && !worse) return null;
  const id = await openCorrectiveActionTx(tx, {
    organizationId: v.organizationId,
    establishmentId: v.establishmentId,
    source: "nuisibles",
    sourceId: v.id,
    dedupKey: v.correctiveActionId ? `nuisibles:${v.id}:aggrave` : `nuisibles:${v.id}`,
    title: `Nuisibles : ${activityLabel(v.activity).toLowerCase()} constatée le ${v.visitOn.split("-").reverse().join("/")}`,
    detail: [
      v.pests.length ? `Nuisibles : ${v.pests.map(pestLabel).join(", ")}.` : null,
      v.findings ? `Constat : ${phraseTapee(v.findings)}` : null,
      v.recommendations ? `Recommandations : ${phraseTapee(v.recommendations)}` : null,
    ]
      .filter(Boolean)
      .join(" "),
    createdBy: by,
  });
  // Une aggravation garde le lien vers le premier écart : un passage signé ne se modifie plus (garde en base).
  if (!v.correctiveActionId) await tx.update(V).set({ correctiveActionId: id }).where(eq(V.id, v.id));
  // Qui vient de le noter le sait déjà ; quand le technicien signe, tous les responsables sont prévenus (C16-202).
  const who = await membersWith(tx, v.organizationId, "haccp.manage", v.establishmentId, by);
  await dispatchNotification(tx, v.organizationId, who, {
    category: "hygiene",
    kind: "nuisibles_activite",
    title:
      `${estName} : ${worse ? "nuisibles, activité forte confirmée par le technicien" : "nuisibles signalés"}`.slice(
        0,
        200,
      ),
    body: `${activityLabel(v.activity)}${v.pests.length ? ` · ${v.pests.map(pestLabel).join(", ")}` : ""}`,
    href: `/haccp/nuisibles?e=${v.establishmentId}`,
  });
  return id;
}

/**
 * Enregistre un passage. `withSignLink` : crée un lien que le technicien ouvre pour compléter son constat et signer
 * (jeton renvoyé une seule fois). Une activité constatée ouvre une action corrective.
 */
export async function recordVisit(
  ctx: AccessContext,
  input: z.input<typeof visitSchema>,
  opts: { withSignLink?: boolean; now?: Date } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  const data = visitSchema.parse(input);
  const est = await requireEstablishment(ctx, data.establishmentId, dbx);
  const now = opts.now ?? new Date();
  if (data.visitOn > parisDay(now)) throw new HaccpError("Le passage ne peut pas être dans le futur.");
  const ancien = passageTropAncien(data.visitOn, addDays(parisDay(now), -REGISTRE_NUISIBLES_JOURS));
  if (ancien) throw new HaccpError(ancien);
  // C01-161 : des nuisibles cochés sans activité ne prévenaient personne et n'ouvraient aucun écart.
  if (data.pests.length && data.activity === "aucune")
    throw new HaccpError("« Aucune activité » et des nuisibles cochés : corrigez l'un des deux.");
  if (data.pests.length && !data.activity && !opts.withSignLink)
    throw new HaccpError("Nuisibles cochés : indiquez aussi l'activité constatée, faible ou forte.");
  const [contract] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, data.establishmentId), isNull(C.archivedAt)),
    );
  const token = opts.withSignLink ? randomBytes(24).toString("base64url") : null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(V)
      .values({
        ...data,
        organizationId: ctx.organizationId,
        contractId: contract?.id ?? null,
        recordedBy: ctx.userId,
        signTokenHash: token ? hashToken(token) : null,
        signTokenExpiresAt: token ? new Date(now.getTime() + SIGN_LINK_DAYS * 86_400_000) : null,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pest_visit.create",
      entityType: "pest_control_visit",
      entityId: row!.id,
      after: { ...row!, signTokenHash: undefined },
    });
    await openForActivity(tx, row!, est.name, ctx.userId);
    return { visit: row!, token };
  });
}

/** Nouveau lien de signature (l'ancien ne marche plus). Impossible une fois signé. */
export async function renewSignLink(ctx: AccessContext, visitId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  if (!isUuid(visitId)) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  const [v] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, visitId), eq(V.organizationId, ctx.organizationId)));
  if (!v || v.cancelledAt) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.establishmentId, dbx);
  if (v.signedAt) throw new HaccpError("Ce passage est déjà signé.");
  const token = randomBytes(24).toString("base64url");
  await dbx.transaction(async (tx) => {
    // Signé ou annulé entre-temps : le nouveau lien serait mort, on le dit au lieu de le donner (C01-221).
    const [done] = await tx
      .update(V)
      .set({
        signTokenHash: hashToken(token),
        signTokenExpiresAt: new Date(now.getTime() + SIGN_LINK_DAYS * 86_400_000),
      })
      .where(and(eq(V.id, v.id), isNull(V.signedAt), isNull(V.cancelledAt)))
      .returning({ id: V.id });
    if (!done) throw new HaccpError("Ce passage vient d'être signé ou annulé. Rouvrez la page.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pest_visit.sign_link",
      entityType: "pest_control_visit",
      entityId: v.id,
    });
  });
  return token;
}

export async function cancelVisit(ctx: AccessContext, visitId: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new HaccpError("Indiquez le motif de l'annulation.");
  if (!isUuid(visitId)) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  const [v] = await dbx
    .select()
    .from(V)
    .where(and(eq(V.id, visitId), eq(V.organizationId, ctx.organizationId)));
  if (!v || v.cancelledAt) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, v.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [after] = await tx
      .update(V)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300), signTokenHash: null })
      .where(and(eq(V.id, v.id), isNull(V.cancelledAt)))
      .returning();
    if (!after) throw new HaccpError("Passage introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pest_visit.cancel",
      entityType: "pest_control_visit",
      entityId: v.id,
      before: { ...v, signature: undefined },
      after: { ...after!, signature: undefined },
    });
    await closeForCancelledSourceTx(tx, ctx, { source: "nuisibles", sourceIds: [v.id], why });
  });
}

export { nextContractVisit as nextVisitDue } from "@/lib/haccp/contrat-passages";

export async function pestOverview(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [contract] = await dbx
    .select({ c: sansFichiers(C), hasPlan: C.trapPlanSize })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)))
    .orderBy(desc(C.createdAt))
    .limit(1);
  const former = await dbx
    .select({
      id: C.id,
      providerName: C.providerName,
      startsOn: C.startsOn,
      endsOn: C.endsOn,
      archivedAt: C.archivedAt,
      hasPlan: sql<boolean>`${C.trapPlanSize} IS NOT NULL`,
    })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNotNull(C.archivedAt)),
    )
    .orderBy(desc(C.archivedAt));
  const since = addDays(parisDay(now), -REGISTRE_NUISIBLES_JOURS);
  const visits = await dbx
    .select({ v: sansFichiers(V), by: schema.users.displayName })
    .from(V)
    .innerJoin(schema.users, eq(schema.users.id, V.recordedBy))
    .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, establishmentId), gte(V.visitOn, since)))
    .orderBy(desc(V.visitOn), desc(V.createdAt));
  const live = visits.filter((x) => !x.v.cancelledAt);
  const lastContract = live.find((x) => x.v.kind === "contrat")?.v.visitOn ?? null;
  const c = contract?.c ?? null;
  const due = c ? nextContractVisit(lastContract, c.startsOn, c.visitsPerYear) : null;
  const today = parisDay(now);
  const docs = await documentsFor(
    ctx,
    [...(c ? [c.id] : []), ...former.map((x) => x.id)],
    visits.map((x) => x.v.id),
    dbx,
  );
  return {
    contract: c ? { ...c, hasPlan: !!contract!.hasPlan, documents: docs.get(c.id) ?? [] } : null,
    formerContracts: former.map((x) => ({ ...x, documents: docs.get(x.id) ?? [] })),
    visits: visits.map(({ v, by }) => ({
      ...v,
      documents: docs.get(v.id) ?? [],
      hasSignature: !!v.signedAt,
      signLinkValid: !!v.signTokenHash && !!v.signTokenExpiresAt && v.signTokenExpiresAt > now && !v.signedAt,
      recordedByName: by,
    })),
    nextDue: due,
    late: !!due && due < today,
    contractExpired: !!c?.endsOn && c.endsOn < today,
    // C01-055 : prévenir 30 jours avant la fin, pas le lendemain.
    contractEndsSoon: !!c?.endsOn && c.endsOn >= today && c.endsOn <= addDays(today, 30),
    last12: live.filter((x) => x.v.visitOn >= addDays(today, -365)).length,
    // C01-163 : « 4 / 4 prévus » avec quatre interventions ponctuelles et aucun passage du contrat.
    last12Contract: live.filter((x) => x.v.kind === "contrat" && x.v.visitOn >= addDays(today, -365)).length,
    withActivity: live.filter((x) => x.v.activity && x.v.activity !== "aucune" && x.v.visitOn >= addDays(today, -365))
      .length,
  };
}

export async function readVisitSignature(ctx: AccessContext, visitId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(visitId)) return null;
  const [v] = await dbx
    .select({ est: V.establishmentId, sig: V.signature })
    .from(V)
    .where(and(eq(V.id, visitId), eq(V.organizationId, ctx.organizationId)));
  if (!v?.sig) return null;
  await requireEstablishment(ctx, v.est, dbx);
  return v.sig;
}

// ---------- Lien du technicien (page publique, sans compte) ----------

async function visitByToken(token: string, now: Date, dbx: DB) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await dbx
    .select({ v: sansFichiers(V), est: schema.establishments.name, c: sansFichiers(C) })
    .from(V)
    .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
    .leftJoin(C, eq(C.id, V.contractId))
    .where(and(eq(V.signTokenHash, hashToken(token)), organisationOuverte(V.organizationId)));
  if (!row || row.v.cancelledAt || row.v.signedAt || !row.v.signTokenExpiresAt || row.v.signTokenExpiresAt <= now)
    return null;
  return row;
}

/**
 * Réponse perdue (réseau coupé juste après l'écriture) : le technicien renvoie exactement la même signature dans le quart
 * d'heure. Elle est déjà enregistrée : il reçoit la confirmation, pas « lien plus valable », et rien n'est réécrit.
 */
async function alreadySigned(token: string, name: string, png: Uint8Array, now: Date, dbx: Pick<DB, "select">) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await dbx
    .select({ v: V, est: schema.establishments.name })
    .from(V)
    .innerJoin(schema.establishments, eq(schema.establishments.id, V.establishmentId))
    .where(eq(V.signTokenHash, hashToken(token)));
  if (!row?.v.signedAt || !row.v.signature || row.v.cancelledAt || row.v.signerName !== name) return null;
  if (now.getTime() - row.v.signedAt.getTime() > 15 * 60_000 || !Buffer.from(png).equals(row.v.signature)) return null;
  return { establishmentName: row.est };
}

/** Ce que voit le technicien : établissement, prestataire, date, ce que l'équipe a déjà noté. */
export async function publicVisitForSigning(token: string, now = new Date(), dbx: DB = defaultDb) {
  const row = await visitByToken(token, now, dbx);
  if (!row) return null;
  const { v } = row;
  return {
    establishmentName: row.est,
    providerName: row.c?.providerName ?? null,
    certibiocideNumber: row.c?.certibiocideNumber ?? null,
    visitOn: v.visitOn,
    kind: v.kind,
    technicianName: v.technicianName,
    activity: v.activity,
    pests: v.pests,
    findings: v.findings,
    actions: v.actions,
    recommendations: v.recommendations,
    products: v.products,
    expiresAt: v.signTokenExpiresAt!,
  };
}

export const signSchema = z
  .object({
    technicianName: z.string().trim().min(2, "Votre nom est obligatoire").max(120),
    activity: activityEnum,
    pests: z.array(z.enum(pestCodes)).max(PESTS.length).default([]),
    findings: optText(2000),
    actions: optText(2000),
    recommendations: optText(2000),
    products: optText(1000),
    signature: z.string().max(200_000),
  })
  .refine((s) => s.activity === "aucune" || s.pests.length > 0, {
    message: "Précisez les nuisibles constatés",
    path: ["pests"],
  });

/** Le technicien complète et signe : le lien ne sert qu'une fois. */
export async function signVisit(
  token: string,
  input: z.input<typeof signSchema>,
  meta: { ip?: string | null } = {},
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const data = signSchema.parse(input);
  let png: Uint8Array | null;
  try {
    png = parseDrawnSignature(data.signature);
  } catch (e) {
    throw new HaccpError((e as DrawnSignatureError).message);
  }
  if (!png) throw new HaccpError("Tracez votre signature pour valider le passage.");
  const row = await visitByToken(token, now, dbx);
  if (!row) {
    const deja = await alreadySigned(token, data.technicianName, png, now, dbx);
    if (deja) return deja;
    throw new HaccpError(
      "Ce lien n'est plus valable (déjà signé, annulé ou expiré). Demandez un nouveau lien au restaurant.",
    );
  }
  return dbx.transaction(async (tx) => {
    const [after] = await tx
      .update(V)
      .set({
        technicianName: data.technicianName,
        activity: data.activity,
        pests: data.pests,
        findings: data.findings,
        actions: data.actions,
        recommendations: data.recommendations,
        products: data.products,
        signature: Buffer.from(png),
        signedAt: now,
        signerName: data.technicianName,
        // Le lien est mort (signé, sans échéance) ; son empreinte reste pour reconnaître la même signature renvoyée.
        signTokenExpiresAt: null,
      })
      .where(and(eq(V.id, row.v.id), isNull(V.signedAt), isNull(V.cancelledAt)))
      .returning();
    if (!after) {
      const deja = await alreadySigned(token, data.technicianName, png, now, tx);
      if (deja) return deja;
      throw new HaccpError("Ce passage vient d'être signé ou annulé. Demandez un nouveau lien au restaurant.");
    }
    await writeAudit(tx, {
      organizationId: after.organizationId,
      userId: null,
      action: "pest_visit.sign",
      entityType: "pest_control_visit",
      entityId: after.id,
      after: {
        technicianName: data.technicianName,
        activity: data.activity,
        pests: data.pests,
        ip: meta.ip ?? null,
        signedAt: now.toISOString(),
      },
    });
    await openForActivity(tx, after, row.est, null, row.v);
    return { establishmentName: row.est };
  });
}

/** Jours de répit après la clôture d'un écart « nuisibles » qui n'est pas réglé. */
const PEST_AGAIN_DAYS = 15;

/**
 * Planificateur : passage prévu au contrat en retard de plus de 15 jours, ou contrat arrivé à échéance → une action
 * corrective à la fois : tant qu'elle est ouverte, le mois suivant n'en ouvre pas une deuxième (C01-160). Close sans que
 * le passage ou le contrat soit réglé, elle revient le mois suivant.
 */
export async function runPestReminders(now = new Date(), dbx: DB = defaultDb) {
  const today = parisDay(now),
    month = today.slice(0, 7);
  // Sans le plan des pièges (jusqu'à 5 Mo par contrat) : cette passe relit les contrats de tous les restaurants (C01-220).
  const contracts = await dbx
    .select(sansFichiers(C))
    .from(C)
    // C01-310 : société suspendue, personne ne peut appeler le prestataire ni clore l'écart (même règle que C16-166).
    .where(and(isNull(C.archivedAt), organisationOuverte(C.organizationId)));
  const suite = chacun("nuisibles");
  let opened = 0;
  for (const c of contracts) {
    await suite.essayer(
      `contrat ${c.id}`,
      async () => {
        // C01-025 : passages de l'établissement (comme la page), pas du seul contrat : après un renouvellement, le passage fait
        // sous l'ancien contrat compte encore et n'ouvre plus un faux retard.
        const [last] = await dbx
          .select({ d: V.visitOn })
          .from(V)
          .where(
            and(
              eq(V.organizationId, c.organizationId),
              eq(V.establishmentId, c.establishmentId),
              eq(V.kind, "contrat"),
              isNull(V.cancelledAt),
            ),
          )
          .orderBy(desc(V.visitOn))
          .limit(1);
        const due = nextContractVisit(last?.d ?? null, c.startsOn, c.visitsPerYear);
        const items: { key: string; title: string; detail: string }[] = [];
        if (due && addDays(due, 15) < today)
          items.push({
            key: `nuisibles_retard:${c.id}:${month}`,
            title: `Passage nuisibles en retard (prévu vers le ${due.split("-").reverse().join("/")})`,
            detail: `Contrat ${c.providerName} : ${pluriel(c.visitsPerYear, "passage")} par an. Appelez le prestataire, puis notez le passage dans ALTAIR (Nuisibles).`,
          });
        if (c.endsOn && c.endsOn < today)
          items.push({
            key: `nuisibles_contrat:${c.id}:${month}`,
            title: `Contrat nuisibles échu le ${c.endsOn.split("-").reverse().join("/")}`,
            detail: `Contrat ${c.providerName} : renouvelez-le ou enregistrez le nouveau contrat dans ALTAIR (Nuisibles).`,
          });
        for (const it of items) {
          const [exists] = await dbx
            .select({ id: CA.id })
            .from(CA)
            .where(
              and(
                eq(CA.organizationId, c.organizationId),
                eq(CA.establishmentId, c.establishmentId),
                or(
                  eq(CA.dedupKey, it.key),
                  // Close le 31, elle revenait le 1er, dès le lendemain (C16-295).
                  and(
                    or(isNull(CA.closedAt), gt(CA.closedAt, new Date(now.getTime() - PEST_AGAIN_DAYS * 86_400_000))),
                    like(CA.dedupKey, `${it.key.slice(0, it.key.indexOf(":") + 1)}%`),
                  ),
                ),
              ),
            )
            .limit(1);
          if (exists) continue;
          await dbx.transaction((tx) =>
            openCorrectiveActionTx(tx, {
              organizationId: c.organizationId,
              establishmentId: c.establishmentId,
              source: "nuisibles",
              sourceId: c.id,
              dedupKey: it.key,
              title: it.title,
              detail: it.detail,
              detectedAt: now,
            }),
          );
          opened++;
        }
      },
      c.organizationId,
    );
  }
  suite.conclure();
  return { opened };
}
