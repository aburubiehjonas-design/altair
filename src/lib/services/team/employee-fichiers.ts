import { sealFileData, openFileData } from "@/lib/team/file-crypt";
import { createHash } from "node:crypto";
import { eq, and, asc, desc, sql, gte, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canAccessEstablishment, hasPermission } from "@/lib/auth/permissions";
import { managerCanReadFile, fileSensitivity } from "@/lib/team/file-rules";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { assertNotAssistance, lecteurReel } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";
import { tellSentFileRemoved } from "@/lib/services/team/alertes-salarie";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith, reachedSomeone } from "@/lib/services/core/notification-commun";
import { nightDays } from "@/lib/notify/priority";
import { shiftsToCover } from "@/lib/services/team/arrets-envoyes";
import { plannedText } from "@/lib/team/absence-overlap";
import { readSickDates, sickDatesText, type SickDates } from "@/lib/team/arrets";
import { jourParis } from "@/lib/format/date-heure";
import {
  loadEmployeeFor,
  SpaceError,
  MAX_FILE_BYTES,
  sniffMime,
  requireMe,
  employeesWithAccess,
  frDay,
  isUuid,
} from "@/lib/services/team/employee-commun";

/* ── Fichiers du salarié ───────────────────────────────────────────────── */

export const FILE_CATEGORIES = [
  { code: "bulletin", label: "Bulletin de paie" },
  { code: "contrat", label: "Contrat et avenant signés" },
  { code: "attestation", label: "Attestation" },
  { code: "identite", label: "Pièce d'identité, titre de séjour" },
  { code: "sante", label: "Santé, visite médicale" },
  { code: "dpae", label: "Déclaration préalable à l'embauche (DPAE)" },
  { code: "dpae_preparee", label: "DPAE préparée par ALTAIR (à déposer)" },
  { code: "fin_contrat", label: "Documents de fin de contrat" },
  { code: "releve_heures", label: "Relevé d'heures signé" },
  { code: "formation", label: "Attestation de formation" },
  { code: "entretien", label: "Compte rendu d'entretien" },
  { code: "transport", label: "Justificatif de transport (Navigo…)" },
  { code: "autre", label: "Autre document" },
] as const;
export const fileCategoryLabel = (c: string) => FILE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

/** Doublon exact d'un fichier salarié (même SHA-256, même organisation) : nommé si l'appelant voit ce salarié, sinon masqué. */
export type FileDuplicate = { id: string; title: string; employeeId: string } | { hidden: true } | null;

export async function uploadEmployeeFileDetailed(
  ctx: AccessContext,
  employeeId: string,
  input: {
    category: string;
    title?: string | null;
    period?: string | null;
    fileName: string;
    bytes: Uint8Array;
    visibleToEmployee?: boolean;
    /** Dépôt fait par un responsable : le salarié est prévenu si le document lui est visible (C16-247). */
    announce?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<{ id: string; duplicate: FileDuplicate; notice?: "prevenu" | "sans_acces" }> {
  assertPermission(ctx, "team.manage");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!FILE_CATEGORIES.some((c) => c.code === input.category)) throw new SpaceError("Catégorie obligatoire.");
  if (!input.bytes.length) throw new SpaceError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES) throw new SpaceError("Fichier trop lourd : 5 Mo au maximum.");
  const mime = sniffMime(input.bytes);
  if (!mime) throw new SpaceError("Format accepté : PDF, JPEG, PNG ou WebP.");
  const period = input.period?.trim() || null;
  if (period && !/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(period)) throw new SpaceError("Mois invalide.");
  if (input.category === "bulletin" && !period) throw new SpaceError("Indiquez le mois du bulletin.");
  // Un fichier de santé ne se dépose que si on peut le relire (team.sensitive, ADR-095/096). Les autres pièces restreintes
  // (contrat, DPAE, identité…) se déposent sans pouvoir être relues : le manager qui embauche range, la direction consulte.
  if (input.category === "sante" && !managerCanReadFile(ctx, input.category))
    throw new SpaceError("Documents de santé : réservés aux rôles qui voient les données sensibles.");
  const title = (
    input.title?.trim() ||
    (input.category === "bulletin" && period
      ? `Bulletin de paie ${period.split("-").reverse().join("/")}`
      : fileCategoryLabel(input.category))
  ).slice(0, 120);
  const fileName = input.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  return dbx.transaction(async (tx) => {
    const F = schema.employeeFiles;
    const [d] = await tx
      .select({
        id: F.id,
        title: F.title,
        employeeId: F.employeeId,
        category: F.category,
        est: schema.employees.establishmentId,
      })
      .from(F)
      .innerJoin(schema.employees, eq(schema.employees.id, F.employeeId))
      .where(and(eq(F.organizationId, ctx.organizationId), eq(F.sha256, sha256)))
      .orderBy(asc(F.createdAt))
      .limit(1);
    const duplicate: FileDuplicate = !d
      ? null
      : canAccessEstablishment(ctx, d.est) && managerCanReadFile(ctx, d.category)
        ? { id: d.id, title: d.title, employeeId: d.employeeId }
        : { hidden: true };
    const [row] = await tx
      .insert(F)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        category: input.category,
        title,
        period,
        fileName,
        mime,
        size: input.bytes.length,
        data: sealFileData(input.bytes),
        sha256,
        duplicateOfId: d?.id ?? null,
        visibleToEmployee: input.visibleToEmployee ?? true,
        uploadedBy: ctx.userId,
      })
      .returning({ id: F.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.upload",
      entityType: "employee",
      entityId: e.id,
      after: {
        fileId: row!.id,
        category: input.category,
        title,
        size: input.bytes.length,
        sha256,
        duplicateOf: d?.id ?? null,
      },
    });
    if (!input.announce || input.visibleToEmployee === false || e.userId === ctx.userId)
      return { id: row!.id, duplicate };
    if (!(await employeesWithAccess(ctx.organizationId, [e.id], tx)).has(e.id))
      return { id: row!.id, duplicate, notice: "sans_acces" as const };
    // Le nom du document reste dans l'espace (« Avertissement » sur un écran verrouillé). Texte toujours pareil : dix pièces
    // déposées à la suite ne font qu'une alerte.
    const r = await dispatchNotification(tx, ctx.organizationId, [e.userId!], {
      category: "documents_rh",
      kind: "document_disponible",
      title: "Nouveau document dans votre espace",
      body: "À retrouver dans Mon planning, rubrique Documents.",
      href: "/mon-planning/documents",
      emailSansTelephone: true,
    });
    return { id: row!.id, duplicate, ...(reachedSomeone(r) ? { notice: "prevenu" as const } : {}) };
  });
}

export async function uploadEmployeeFile(
  ctx: AccessContext,
  employeeId: string,
  input: {
    category: string;
    title?: string | null;
    period?: string | null;
    fileName: string;
    bytes: Uint8Array;
    visibleToEmployee?: boolean;
    announce?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<string> {
  return (await uploadEmployeeFileDetailed(ctx, employeeId, input, dbx)).id;
}

const fileColumns = {
  id: schema.employeeFiles.id,
  employeeId: schema.employeeFiles.employeeId,
  category: schema.employeeFiles.category,
  title: schema.employeeFiles.title,
  period: schema.employeeFiles.period,
  fileName: schema.employeeFiles.fileName,
  mime: schema.employeeFiles.mime,
  size: schema.employeeFiles.size,
  visibleToEmployee: schema.employeeFiles.visibleToEmployee,
  duplicateOfId: schema.employeeFiles.duplicateOfId,
  createdAt: schema.employeeFiles.createdAt,
};

/** Fichiers d'un salarié vus par la direction ; les documents de santé sont masqués sans team.sensitive (on dit combien). */
export async function listEmployeeFilesDetailed(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  const rows = await dbx
    .select(fileColumns)
    .from(schema.employeeFiles)
    .where(and(eq(schema.employeeFiles.organizationId, ctx.organizationId), eq(schema.employeeFiles.employeeId, e.id)))
    .orderBy(desc(schema.employeeFiles.period), desc(schema.employeeFiles.createdAt));
  const files = rows
    .filter((f) => managerCanReadFile(ctx, f.category))
    .map((f) => ({ ...f, sensitivity: fileSensitivity(f.category) }));
  return { files, hiddenCount: rows.length - files.length };
}

export async function listEmployeeFiles(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  return (await listEmployeeFilesDetailed(ctx, employeeId, dbx)).files;
}

export async function myFiles(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  const rows = await dbx
    .select(fileColumns)
    .from(schema.employeeFiles)
    .where(
      and(
        eq(schema.employeeFiles.organizationId, ctx.organizationId),
        eq(schema.employeeFiles.employeeId, me.id),
        eq(schema.employeeFiles.visibleToEmployee, true),
      ),
    )
    .orderBy(desc(schema.employeeFiles.period), desc(schema.employeeFiles.createdAt));
  const since = selfWithdrawSince();
  const sent = rows.some((f) => f.createdAt >= since) ? await selfSentFileIds(ctx, me.id, dbx) : [];
  return rows.map((f) => ({ ...f, canWithdraw: f.createdAt >= since && sent.includes(f.id) }));
}

/** Documents que le salarié peut déposer lui-même depuis « Mon planning » (v0.236). */
export const SELF_UPLOAD_CATEGORIES = [
  { code: "sante", label: "Arrêt maladie, justificatif médical" },
  { code: "identite", label: "Pièce d'identité, titre de séjour" },
  { code: "autre", label: "Autre justificatif" },
] as const;
/** Un document envoyé par erreur se retire soi-même pendant 24 heures ; ensuite, il fait partie du dossier. */
const SELF_WITHDRAW_MS = 24 * 3_600_000;
const selfWithdrawSince = () => new Date(Date.now() - SELF_WITHDRAW_MS);
/**
 * Documents envoyés par le salarié lui-même depuis Mon espace, d'après le journal. « Déposé par » ne suffit pas : un
 * responsable qui signe sa propre demande est aussi l'auteur de l'exemplaire signé, et une preuve ne se retire pas.
 */
async function selfSentFileIds(ctx: AccessContext, employeeId: string, dbx: Pick<DB, "select">): Promise<string[]> {
  const L = schema.auditLog;
  const rows = await dbx
    .select({ id: sql<string | null>`${L.after}->>'fileId'` })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.userId, ctx.userId),
        eq(L.action, "file.self_upload"),
        eq(L.entityId, employeeId),
        gte(L.createdAt, selfWithdrawSince()),
      ),
    );
  return rows.flatMap((r) => (r.id ? [r.id] : []));
}
/** Même titre et même lien à l'envoi et quand le document est retiré. */
const uploadNotice = (me: { id: string; firstName: string; lastName: string }) => ({
  title: `Document déposé par ${me.firstName} ${me.lastName}`,
  href: `/equipe/${me.id}?onglet=documents`,
});

/** Alerte du responsable : les dates et les services à confier, sans le motif. */
async function absenceBody(
  tx: Pick<DB, "select">,
  organizationId: string,
  me: { id: string; establishmentId: string },
  d: SickDates,
) {
  const shifts = await shiftsToCover(organizationId, me, d, tx);
  const todo = shifts.length ? ` Services à confier : ${plannedText(shifts)}.` : " Aucun service prévu ces jours-là.";
  return `Absence : ${sickDatesText(d).toLowerCase()}.${todo} À poser au planning depuis sa fiche, onglet Documents.`;
}

/**
 * Le salarié dépose un document sur sa propre fiche (arrêt maladie, pièce d'identité…). Visible de lui et de la direction
 * (les documents de santé seulement des rôles qui voient les données sensibles). La direction est prévenue sans le motif.
 */
export async function uploadMyFile(
  ctx: AccessContext,
  input: {
    category: string;
    title?: string | null;
    fileName: string;
    bytes: Uint8Array;
    /** Arrêt de travail : premier et dernier jour, facultatifs (tour 201). */
    sickFrom?: string;
    sickTo?: string;
  },
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (me.archivedAt) throw new SpaceError("Votre fiche n'est plus active : remettez le document à votre responsable.");
  const cat = SELF_UPLOAD_CATEGORIES.find((c) => c.code === input.category);
  if (!cat) throw new SpaceError("Choisissez le type de document.");
  if (!input.bytes.length) throw new SpaceError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES)
    throw new SpaceError("Fichier trop lourd (5 Mo au maximum). Prenez plutôt une photo.");
  const mime = sniffMime(input.bytes);
  if (!mime) throw new SpaceError("Ce fichier ne convient pas : prenez une photo ou choisissez un PDF.");
  const arret = cat.code === "sante" ? readSickDates(input.sickFrom ?? "", input.sickTo ?? "", jourParis()) : null;
  if (typeof arret === "string") throw new SpaceError(arret);
  const title = (input.title?.trim() || (arret ? `Arrêt : ${sickDatesText(arret).toLowerCase()}` : cat.label)).slice(
    0,
    120,
  );
  const fileName = input.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "document";
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `depot_document:${me.id}`);
    // Renvoyé parce que la réponse s'est perdue en route : le responsable recevait deux fois le même papier (tour 59).
    const F = schema.employeeFiles;
    const [same] = await tx
      .select({ title: F.title, createdAt: F.createdAt })
      .from(F)
      .where(
        and(
          eq(F.organizationId, ctx.organizationId),
          eq(F.employeeId, me.id),
          eq(F.category, cat.code),
          eq(F.sha256, sha256),
          eq(F.visibleToEmployee, true),
        ),
      )
      .limit(1);
    if (same)
      throw new SpaceError(
        `Ce document est déjà dans vos documents depuis le ${frDay(jourParis(same.createdAt))} (« ${same.title} ») : pas besoin de le renvoyer.`,
      );
    const [row] = await tx
      .insert(schema.employeeFiles)
      .values({
        organizationId: ctx.organizationId,
        employeeId: me.id,
        category: cat.code,
        title,
        period: null,
        fileName,
        mime,
        size: input.bytes.length,
        data: sealFileData(input.bytes),
        sha256,
        visibleToEmployee: true,
        uploadedBy: ctx.userId,
      })
      .returning({ id: schema.employeeFiles.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.self_upload",
      entityType: "employee",
      entityId: me.id,
      after: { fileId: row!.id, category: cat.code, size: input.bytes.length, sha256, ...(arret && { arret }) },
    });
    // Santé : seuls les rôles qui peuvent le lire sont prévenus, et le motif n'apparaît jamais dans la notification.
    const managers = await membersWith(
      tx,
      ctx.organizationId,
      cat.code === "sante" ? "team.sensitive" : "team.manage",
      me.establishmentId,
      ctx.userId,
    );
    if (managers.length)
      await dispatchNotification(tx, ctx.organizationId, managers, {
        category: "absences",
        kind: "document_salarie",
        body: arret
          ? await absenceBody(tx, ctx.organizationId, me, arret)
          : "À consulter sur sa fiche, onglet Documents.",
        ...uploadNotice(me),
        // Absent cette nuit ou demain : l'alerte n'attend pas 7 h, il faut le remplacer.
        nightOk: !!arret && nightDays(new Date()).some((d) => d >= arret.from && d <= arret.to),
        emailSansTelephone: true,
      });
    return row!.id;
  });
}

/** Le salarié retire un document qu'il vient d'envoyer (mauvaise photo, mauvais fichier), dans les 24 heures. */
export async function withdrawMyFile(ctx: AccessContext, fileId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  if (!isUuid(fileId)) throw new SpaceError("Document introuvable.", { code: "introuvable" });
  const F = schema.employeeFiles;
  const mine = and(
    eq(F.organizationId, ctx.organizationId),
    eq(F.employeeId, me.id),
    inArray(F.id, await selfSentFileIds(ctx, me.id, dbx)),
    gte(F.createdAt, selfWithdrawSince()),
  );
  await dbx.transaction(async (tx) => {
    const [f] = await tx
      .delete(F)
      .where(and(eq(F.id, fileId), mine))
      .returning({ category: F.category, sha256: F.sha256 });
    if (!f) {
      // Déjà retiré, réponse perdue par une coupure de réseau (tour 199) : c'est ce qui est demandé.
      const [there] = await tx
        .select({ id: F.id })
        .from(F)
        .where(and(eq(F.id, fileId), eq(F.organizationId, ctx.organizationId), eq(F.employeeId, me.id)));
      if (!there) return;
      throw new SpaceError(
        "Ce document ne peut plus être retiré ici : demandez à votre responsable de le supprimer de votre fiche.",
      );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.self_withdraw",
      entityType: "employee",
      entityId: me.id,
      before: { fileId, category: f.category, sha256: f.sha256 },
    });
    // L'alerte du responsable ne mène plus à rien, sauf si un autre document récent l'attend sur la fiche.
    const [other] = await tx.select({ id: F.id }).from(F).where(mine).limit(1);
    if (!other) await settleNotifications(tx, ctx.organizationId, { kinds: ["document_salarie"], ...uploadNotice(me) });
  });
}

/**
 * Téléchargement : la direction (team.view, établissement accessible ; team.sensitive en plus pour la santé) ou le salarié lui-même
 * si le fichier lui est visible. Les niveaux « confidentiel » et « restreint » sont inscrits dans file_downloads (ADR-096).
 */
export async function readEmployeeFile(
  ctx: AccessContext,
  fileId: string,
  opts: { disposition?: "inline" | "attachment"; ip?: string | null } = {},
  dbx: DB = defaultDb,
) {
  if (!isUuid(fileId)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const [f] = await dbx
    .select({ f: schema.employeeFiles, est: schema.employees.establishmentId, userId: schema.employees.userId })
    .from(schema.employeeFiles)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeFiles.employeeId))
    .where(and(eq(schema.employeeFiles.id, fileId), eq(schema.employeeFiles.organizationId, ctx.organizationId)));
  if (!f) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const manager =
    hasPermission(ctx, "team.view") && canAccessEstablishment(ctx, f.est) && managerCanReadFile(ctx, f.f.category);
  const self = f.userId === ctx.userId && f.f.visibleToEmployee;
  if (!manager && !self) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const sensitivity = fileSensitivity(f.f.category);
  if (sensitivity !== "normal") {
    await dbx.transaction(async (tx) => {
      await tx.insert(schema.fileDownloads).values({
        organizationId: ctx.organizationId,
        userId: lecteurReel(ctx),
        source: "employee_file",
        entityId: f.f.id,
        fileName: f.f.fileName,
        sha256: f.f.sha256,
        sensitivity,
        disposition: opts.disposition ?? "inline",
        ip: opts.ip ?? null,
      });
      // « restreint » (santé) : aussi au journal d'audit, comme les documents d'entreprise restreints (ADR-096). Sans le titre ni le nom du fichier.
      if (sensitivity === "restreint")
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "file.download",
          entityType: "employee",
          entityId: f.f.employeeId,
          after: { fileId: f.f.id, category: f.f.category, disposition: opts.disposition ?? "inline", self: !manager },
          ip: opts.ip ?? null,
        });
    });
  }
  return { fileName: f.f.fileName, mime: f.f.mime, data: openFileData(f.f.data) };
}

/** Suppression physique (garde-fous : team.manage, organisation, établissement, team.sensitive pour la santé, audit). Pas d'historique de versions (K-134). */
export async function deleteEmployeeFile(ctx: AccessContext, fileId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(fileId)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const [f] = await dbx
    .select({ ...fileColumns, sha256: schema.employeeFiles.sha256, est: schema.employees.establishmentId })
    .from(schema.employeeFiles)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeFiles.employeeId))
    .where(and(eq(schema.employeeFiles.id, fileId), eq(schema.employeeFiles.organizationId, ctx.organizationId)));
  if (!f) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, f.est, dbx);
  // Même règle que la lecture : un fichier de santé sans team.sensitive n'existe pas pour l'appelant.
  if (!managerCanReadFile(ctx, f.category)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.employeeFiles).where(eq(schema.employeeFiles.id, fileId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.delete",
      entityType: "employee",
      entityId: f.employeeId,
      before: { fileId, category: f.category, title: f.title },
    });
    await tellSentFileRemoved(tx, ctx, f);
  });
}
