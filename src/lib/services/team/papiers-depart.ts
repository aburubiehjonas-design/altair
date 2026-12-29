/**
 * Papiers d'un salarié qui n'ouvre plus son espace (tours 189 et 190) : son dernier relevé d'heures se signe par le lien reçu par
 * e-mail, et un document de son dossier (dernier bulletin, certificat de travail…) lui part en pièce jointe, d'un geste du responsable.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { writeAudit } from "@/lib/services/core/audit";
import { DOUBLE_GESTE_SECONDES, unSeulGeste } from "@/lib/services/core/double-geste";
import { enqueueMail, teamMailConfig } from "@/lib/services/core/mail";
import { signatureMailReady } from "@/lib/services/team/signatures";
import { currentEmail, refusal } from "@/lib/services/team/signatures-commun";
import { SpaceError, employeesWithAccess, isUuid, loadEmployeeFor } from "@/lib/services/team/employee-commun";
import { managerCanReadFile } from "@/lib/team/file-rules";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";

/** Jamais par e-mail : la santé, et le compte rendu d'entretien qui se lit avec le salarié. */
const NEVER_MAILED = ["sante", "entretien"];
export const canBeMailed = (category: string) => !NEVER_MAILED.includes(category);

/** Relevé d'heures du dernier mois travaillé d'une personne partie : où en est sa signature par e-mail. */
export interface LeaverSheet {
  id: string;
  name: string;
  email: string | null;
  /** AAAA-MM. */ month: string;
  status: "a_envoyer" | "envoye" | "signe" | "refuse";
  at: Date | null;
}

/** Pour les personnes parties qui ont travaillé sur la période : le mois à signer, son état et l'adresse de la fiche. */
export async function leaverSheets(
  ctx: AccessContext,
  people: { id: string; name: string }[],
  end: string,
  dbx: DB = defaultDb,
): Promise<LeaverSheet[]> {
  assertPermission(ctx, "team.manage");
  if (!people.length) return [];
  const ids = people.map((p) => p.id);
  const E = schema.employees,
    C = schema.employeeContracts,
    R = schema.signatureRequests;
  const [files, lasts, requests] = await Promise.all([
    dbx
      .select({ id: E.id, email: E.email })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, ids))),
    dbx
      .select({ id: C.employeeId, last: sql<string | null>`max(${C.endDate})` })
      .from(C)
      .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids)))
      .groupBy(C.employeeId),
    dbx
      .select({
        employeeId: R.employeeId,
        title: R.title,
        status: R.status,
        createdAt: R.createdAt,
        signedAt: R.signedAt,
        expiresAt: R.expiresAt,
      })
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), inArray(R.employeeId, ids), eq(R.kind, "releve_heures")))
      .orderBy(desc(R.createdAt)),
  ]);
  return people.map((p) => {
    const last = lasts.find((l) => l.id === p.id)?.last;
    // Une semaine à cheval sur deux mois : celui du dernier jour travaillé, pas celui d'après le départ.
    const month = (last && last < end ? last : end).slice(0, 7);
    const mine = requests.filter(
      (r) => r.employeeId === p.id && r.title.endsWith(` · ${month.split("-").reverse().join("/")}`),
    );
    const signed = mine.find((r) => r.status === "signe");
    const latest = mine.find((r) => r.status !== "annule");
    const base = { id: p.id, name: p.name, email: currentEmail(files.find((f) => f.id === p.id)?.email), month };
    if (signed) return { ...base, status: "signe", at: signed.signedAt };
    if (latest?.status === "refuse") return { ...base, status: "refuse", at: latest.createdAt };
    // Lien expiré : rien ne se signe plus, c'est de nouveau à envoyer.
    if (latest?.status === "en_attente" && latest.expiresAt > new Date())
      return { ...base, status: "envoye", at: latest.createdAt };
    return { ...base, status: "a_envoyer", at: null };
  });
}

/** Documents déjà partis par e-mail depuis ce dossier, d'après le journal : identifiant du fichier et date du dernier envoi. */
export async function mailedFiles(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  const L = schema.auditLog;
  const rows = await dbx
    .select({ id: sql<string | null>`${L.after}->>'fileId'`, at: L.createdAt })
    .from(L)
    .where(and(eq(L.organizationId, ctx.organizationId), eq(L.action, "file.email"), eq(L.entityId, e.id)))
    .orderBy(L.createdAt);
  return new Map(rows.flatMap((r) => (r.id ? [[r.id, r.at] as const] : [])));
}

/** Le dossier peut-il partir par e-mail ? Personne sans accès à Mon planning, adresse sur la fiche, boîte d'envoi active. */
export async function mailsPapers(
  ctx: AccessContext,
  e: { id: string; email: string | null },
  dbx: DB = defaultDb,
): Promise<string | null> {
  if (!hasPermission(ctx, "team.manage")) return null;
  const to = currentEmail(e.email);
  if (!to || (await employeesWithAccess(ctx.organizationId, [e.id], dbx)).has(e.id)) return null;
  return (await signatureMailReady(ctx, dbx)) ? to : null;
}

/** Envoie un document du dossier en pièce jointe. `shownTo` : l'adresse affichée au responsable quand il a confirmé. */
export async function mailEmployeeFile(ctx: AccessContext, fileId: string, shownTo: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(fileId)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const F = schema.employeeFiles;
  const [f] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, fileId), eq(F.organizationId, ctx.organizationId)));
  if (!f) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  const e = await loadEmployeeFor(ctx, f.employeeId, dbx);
  if (!managerCanReadFile(ctx, f.category)) throw new SpaceError("Fichier introuvable.", { code: "introuvable" });
  if (!canBeMailed(f.category))
    throw new SpaceError("Ce type de document ne part pas par e-mail : remettez-le en main propre.");
  const to = currentEmail(e.email);
  if (!to) throw new SpaceError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
  if (to !== currentEmail(shownTo))
    throw new SpaceError(`L'adresse de la fiche a changé (${to}) : rechargez la page, puis renvoyez le document.`);
  if ((await employeesWithAccess(ctx.organizationId, [e.id], dbx)).has(e.id))
    throw new SpaceError("Cette personne a accès à Mon planning : elle y retrouve ses documents.");
  const cfg = await teamMailConfig(ctx.organizationId, dbx);
  if (!cfg) throw new SpaceError("L'envoi d'e-mails n'est pas disponible pour le moment : rien n'est parti.");
  const bytes = openFileData(f.data);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `papier-mail:${f.id}`);
    const L = schema.auditLog;
    const [again] = await tx
      .select({ id: L.id })
      .from(L)
      .where(
        and(
          eq(L.organizationId, ctx.organizationId),
          eq(L.action, "file.email"),
          eq(L.entityId, e.id),
          sql`${L.after}->>'fileId' = ${f.id}`,
          gte(L.createdAt, sql`clock_timestamp() - make_interval(secs => ${DOUBLE_GESTE_SECONDES})`),
        ),
      )
      .limit(1);
    if (again) return { to };
    const [att] = await tx
      .insert(schema.emailAttachments)
      .values({
        organizationId: ctx.organizationId,
        fileName: f.fileName,
        mime: f.mime,
        // Chiffré dans la file comme dans le dossier, le temps de partir.
        content: sealFileData(bytes),
        size: bytes.length,
      })
      .returning({ id: schema.emailAttachments.id });
    const queued = await enqueueMail(
      tx,
      ctx.organizationId,
      {
        kind: "document_dossier",
        to,
        subject: `Votre document : ${f.title}`,
        text: `Bonjour ${e.firstName},\n\nVoici un document de votre dossier, en pièce jointe : ${f.title}.\n\nGardez-le : il peut vous être demandé plus tard.\n\n${cfg.senderName}`,
        attachmentId: att!.id,
      },
      cfg,
    );
    if (!queued) throw new SpaceError(await refusal(ctx.organizationId, cfg, tx));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "file.email",
      entityType: "employee",
      entityId: e.id,
      after: { fileId: f.id, category: f.category, title: f.title, to },
    });
    return { to };
  });
}
