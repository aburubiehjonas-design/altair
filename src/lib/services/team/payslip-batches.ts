/**
 * Bulletins en un seul dépôt (v0.400). Le cabinet comptable (ou la direction) dépose UN PDF avec tous les bulletins du mois :
 * ALTAIR reconnaît chaque page (NIR puis prénom et nom), la personne vérifie et corrige les pages à classer, puis chaque
 * salarié reçoit son bulletin dans son dossier (catégorie « bulletin ») et dans Mon planning › Documents.
 *
 * Réservé aux rôles qui voient les données sensibles (team.sensitive) : le PDF groupé montre la paie de toute l'équipe.
 * ALTAIR ne fait pas la paie et ne lit aucun montant. Le PDF d'origine est effacé dès la distribution ou l'annulation.
 */
import { deMois } from "@/lib/home/dates";
import { nomFichier } from "@/lib/format/sans-accent";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { PDFDocument } from "pdf-lib";
import { PdfEngineError } from "@/lib/pdf-engine/exec";
import { copyablePdf } from "@/lib/pdf-engine/copyable";
import { openPdf } from "@/lib/pdf-engine/open-pdf";
import { logged } from "@/lib/fallback";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { open as openSecret } from "@/lib/auth/secret-box";
import {
  detectPeriod,
  groupPages,
  matchPages,
  monthLabel,
  type PageMatch,
  type SplitCandidate,
} from "@/lib/team/payslip-split";
import { employeesWithAccess, MAX_FILE_BYTES, sniffMime } from "@/lib/services/team/employee-commun";
import { uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import { DomainError } from "@/lib/errors";
import { sansFichiers } from "@/lib/db/sans-fichiers";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export class PayslipBatchError extends DomainError {}

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const PERIOD_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
export const MAX_BATCH_PAGES = 400;

/** Mois précédent (AAAA-MM) : le cas courant, la paie de novembre arrive début décembre. */
export function previousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, "0")}`;
}

/** Texte de chaque page (pdf.js via unpdf). Un PDF scanné rend des pages vides : elles seront « à classer ». */
async function pageTexts(bytes: Uint8Array, count: number): Promise<string[]> {
  try {
    // PDF lu dans un processus borné (audit cyber CX-08).
    const { readPdfSandboxed } = await import("@/lib/files/pdf-sandbox");
    const { pages } = await readPdfSandboxed(bytes, { pages: true });
    return Array.from({ length: count }, (_, i) => pages?.[i] ?? "");
  } catch {
    return Array.from({ length: count }, () => "");
  }
}

async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    const pdf = await openPdf(bytes, { updateMetadata: false });
    // Fichier coupé en route : il s'ouvre, mais la liste des pages manque. Vu ici plutôt qu'en erreur technique plus loin.
    pdf.getPageCount();
    return pdf;
  } catch (e) {
    if (e instanceof PdfEngineError)
      throw new PayslipBatchError(
        "PDF illisible (fichier abîmé ou trop lourd à ouvrir) : téléchargez-le de nouveau, ou demandez au cabinet de l'exporter une autre fois.",
      );
    if (e instanceof Error && /encrypt/i.test(e.message))
      throw new PayslipBatchError(
        "PDF protégé par un mot de passe : demandez au cabinet le même fichier sans mot de passe.",
      );
    throw new PayslipBatchError("PDF illisible : vérifiez le fichier envoyé par le cabinet.");
  }
}

/** Le PDF à découper : ce qui est écrit dans des champs (cachet, signature) est dessiné dans les pages, sinon il se perdrait. */
async function splittable(bytes: Uint8Array): Promise<Uint8Array> {
  const ready = await copyablePdf(bytes).catch(logged("bulletins, champs du PDF", null));
  if (ready) return ready;
  throw new PayslipBatchError(
    "Ce PDF contient des champs (cachet, signature ou cases remplies) qui disparaîtraient en séparant les bulletins : ouvrez-le, imprimez-le « en PDF », puis déposez ce nouveau fichier.",
  );
}

/** Salariés que la personne peut voir (tous ses établissements, sortis compris : le dernier bulletin arrive après le départ). */
async function candidatesFor(ctx: AccessContext, dbx: DB) {
  const E = schema.employees;
  const rows = await dbx
    .select({
      id: E.id,
      firstName: E.firstName,
      lastName: E.lastName,
      birthName: E.birthName,
      nirEnc: E.socialSecurityEnc,
      establishmentId: E.establishmentId,
      userId: E.userId,
      archivedAt: E.archivedAt,
      registryNumber: E.registryNumber,
    })
    .from(E)
    .where(eq(E.organizationId, ctx.organizationId));
  return rows.filter((r) => canAccessEstablishment(ctx, r.establishmentId));
}
const nirOf = (enc: string | null) => {
  if (!enc) return null;
  try {
    return openSecret(enc);
  } catch {
    return null;
  }
};

/** Dépose le PDF groupé : pages comptées, texte lu, chaque page rattachée à un salarié ou laissée « à classer ». */
export async function createPayslipBatch(
  ctx: AccessContext,
  input: { establishmentId: string; fileName: string; bytes: Uint8Array; period?: string | null; today: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!input.bytes.length) throw new PayslipBatchError("Fichier vide.");
  if (input.bytes.length > MAX_FILE_BYTES)
    throw new PayslipBatchError(
      "Fichier trop lourd (5 Mo au maximum) : déposez-le en plusieurs fois, par exemple un PDF par société.",
    );
  if (sniffMime(input.bytes) !== "application/pdf")
    throw new PayslipBatchError("Déposez le PDF des bulletins envoyé par le cabinet (format PDF).");
  const period = input.period?.trim() || null;
  if (period && !PERIOD_RE.test(period)) throw new PayslipBatchError("Mois invalide.");
  const pdf = await loadPdf(input.bytes);
  const count = pdf.getPageCount();
  if (!count) throw new PayslipBatchError("Le PDF ne contient aucune page.");
  if (count > MAX_BATCH_PAGES)
    throw new PayslipBatchError(`Plus de ${MAX_BATCH_PAGES} pages : déposez le fichier en plusieurs fois.`);
  const bytes = await splittable(input.bytes);
  // Noms cherchés dans le fichier d'origine : un cachet dessiné se colle au dernier mot de la page, un nom n'était plus reconnu.
  const texts = await pageTexts(input.bytes, count);
  const people = await candidatesFor(ctx, dbx);
  const candidates: SplitCandidate[] = people.map((p) => ({
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    birthName: p.birthName,
    nir: nirOf(p.nirEnc),
  }));
  const pages = matchPages(texts, candidates);
  const detected = period ?? detectPeriod(texts.join("\n"));
  const finalPeriod = detected ?? previousMonth(input.today);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const fileName = input.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "bulletins.pdf";
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.payslipBatches)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        period: finalPeriod,
        fileName,
        size: input.bytes.length,
        sha256,
        pageCount: count,
        data: sealFileData(bytes),
        pages,
        createdBy: ctx.userId,
      })
      .returning({ id: schema.payslipBatches.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payslip_batch.upload",
      entityType: "payslip_batch",
      entityId: row!.id,
      establishmentId: input.establishmentId,
      after: { period: finalPeriod, pages: count, recognized: pages.filter((p) => p.employeeId).length, sha256 },
    });
    // Tout est sûr (chaque page reconnue par le NIR ou le nom, mois connu, aucun bulletin déjà rangé pour ce mois) : la
    // distribution peut partir sans écran de vérification.
    const recognized = [...new Set(pages.map((p) => p.employeeId).filter((x): x is string => !!x))];
    const already = await employeesWithPayslip(ctx, recognized, finalPeriod, tx);
    const certain =
      !!detected &&
      !already.length &&
      pages.every((p) => p.reason === "nir" || p.reason === "nom" || p.reason === "recap") &&
      pages.some((p) => p.employeeId);
    return { id: row!.id, period: finalPeriod, pages, certain };
  });
}

async function loadBatch(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PayslipBatchError("Dépôt introuvable.", { code: "introuvable" });
  const [b] = await dbx
    .select()
    .from(schema.payslipBatches)
    .where(and(eq(schema.payslipBatches.id, id), eq(schema.payslipBatches.organizationId, ctx.organizationId)));
  if (!b) throw new PayslipBatchError("Dépôt introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, b.establishmentId, dbx);
  return b;
}

/** Le dépôt sans son PDF (plusieurs Mo), pour l'afficher ou l'annuler. */
async function loadBatchLight(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new PayslipBatchError("Dépôt introuvable.", { code: "introuvable" });
  const [b] = await dbx
    .select({
      ...sansFichiers(schema.payslipBatches),
      hasFile: sql<boolean>`${schema.payslipBatches.data} is not null`,
    })
    .from(schema.payslipBatches)
    .where(and(eq(schema.payslipBatches.id, id), eq(schema.payslipBatches.organizationId, ctx.organizationId)));
  if (!b) throw new PayslipBatchError("Dépôt introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, b.establishmentId, dbx);
  return b;
}

/** Parmi ces salariés, ceux qui ont déjà un bulletin rangé pour ce mois. */
async function employeesWithPayslip(ctx: AccessContext, ids: string[], period: string, dbx: DB): Promise<string[]> {
  if (!ids.length) return [];
  const F = schema.employeeFiles;
  const rows = await dbx
    .selectDistinct({ employeeId: F.employeeId })
    .from(F)
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(F.category, "bulletin"),
        eq(F.period, period),
        inArray(F.employeeId, ids),
      ),
    );
  return rows.map((r) => r.employeeId);
}

/** Un dépôt à vérifier : pages, salariés proposés, et qui a déjà un bulletin pour ce mois (pour éviter un doublon). */
export async function getPayslipBatch(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  const batch = await loadBatchLight(ctx, id, dbx);
  const people = await candidatesFor(ctx, dbx);
  const ids = people.map((p) => p.id);
  const existing = await employeesWithPayslip(ctx, ids, batch.period, dbx);
  const access = await employeesWithAccess(ctx.organizationId, ids, dbx);
  return {
    batch,
    employees: people
      .map((p) => ({
        id: p.id,
        name: `${p.lastName.toUpperCase()} ${p.firstName}`,
        archived: !!p.archivedAt,
        registryNumber: p.registryNumber,
        hasAccount: access.has(p.id),
      }))
      .sort((a, z) => Number(a.archived) - Number(z.archived) || a.name.localeCompare(z.name, "fr")),
    alreadyFor: existing,
  };
}

export async function listPayslipBatches(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  const B = schema.payslipBatches;
  return dbx
    .select({
      id: B.id,
      period: B.period,
      fileName: B.fileName,
      pageCount: B.pageCount,
      status: B.status,
      pages: B.pages,
      distributedCount: B.distributedCount,
      distributedAt: B.distributedAt,
      createdAt: B.createdAt,
    })
    .from(B)
    .where(and(eq(B.organizationId, ctx.organizationId), eq(B.establishmentId, establishmentId)))
    .orderBy(desc(B.createdAt))
    .limit(24);
}

/** Une page du PDF déposé, seule, pour la reconnaître avant de la classer (consultation tracée). */
export async function payslipBatchPage(
  ctx: AccessContext,
  id: string,
  page: number,
  dbx: DB = defaultDb,
): Promise<{ bytes: Uint8Array; fileName: string }> {
  assertPermission(ctx, "team.sensitive");
  const b = await loadBatch(ctx, id, dbx);
  if (!b.data)
    throw new PayslipBatchError(
      "Le PDF d'origine a été effacé après la distribution : ouvrez le bulletin dans le dossier du salarié.",
    );
  if (!Number.isInteger(page) || page < 1 || page > b.pageCount)
    throw new PayslipBatchError("Page introuvable.", { code: "introuvable" });
  const src = await loadPdf(await splittable(new Uint8Array(openFileData(b.data))));
  const out = await PDFDocument.create();
  const [p] = await out.copyPages(src, [page - 1]);
  out.addPage(p!);
  const bytes = await enregistrerPdf(out);
  const fileName = `page-${page}.pdf`;
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "payslip_batch.view_page",
    entityType: "payslip_batch",
    entityId: b.id,
    establishmentId: b.establishmentId,
    after: { page },
  });
  return { bytes, fileName };
}

/** Passe un dépôt « à vérifier » à distribué ou annulé, une seule fois, et efface le PDF d'origine. */
async function claimBatch(tx: DB, id: string, status: "distribue" | "annule") {
  const B = schema.payslipBatches;
  const [row] = await tx
    .update(B)
    .set({ status, data: null })
    .where(and(eq(B.id, id), eq(B.status, "a_verifier")))
    .returning({ id: B.id });
  if (!row) throw new PayslipBatchError("Ce dépôt a déjà été distribué ou annulé.");
}

const distributeSchema = z.object({
  period: z.string().regex(PERIOD_RE, "Mois invalide."),
  /** Numéro de page → salarié ("" = ne pas distribuer cette page). */
  assignments: z.record(z.string(), z.string()),
});

/**
 * Distribue : un PDF par salarié (ses pages, dans l'ordre), rangé dans son dossier et visible dans Mon planning.
 * Le salarié qui a un compte est prévenu (cloche, téléphone), sans montant. Le PDF d'origine est ensuite effacé.
 */
export async function distributePayslipBatch(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof distributeSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  const v = distributeSchema.parse(input);
  const b = await loadBatch(ctx, id, dbx);
  if (b.status !== "a_verifier" || !b.data) throw new PayslipBatchError("Ce dépôt a déjà été distribué ou annulé.");
  const people = new Map((await candidatesFor(ctx, dbx)).map((p) => [p.id, p]));
  const pages: PageMatch[] = b.pages.map((p) => {
    const raw = v.assignments[String(p.page)];
    const employeeId = raw === undefined ? p.employeeId : raw || null;
    if (employeeId && !people.has(employeeId))
      throw new PayslipBatchError(`Page ${p.page} : salarié introuvable.`, { code: "introuvable" });
    return { ...p, employeeId, reason: p.reason as PageMatch["reason"] };
  });
  const groups = groupPages(pages);
  if (!groups.size) throw new PayslipBatchError("Aucune page n'est rattachée à un salarié.");
  const src = await loadPdf(await splittable(new Uint8Array(openFileData(b.data))));
  const files: { employeeId: string; bytes: Uint8Array; pages: number[] }[] = [];
  for (const [employeeId, nums] of groups) {
    const out = await PDFDocument.create();
    out.setTitle(`Bulletin de paie ${monthLabel(v.period)}`);
    for (const p of await out.copyPages(
      src,
      nums.map((n) => n - 1),
    ))
      out.addPage(p);
    files.push({ employeeId, bytes: await enregistrerPdf(out), pages: nums });
  }
  const label = monthLabel(v.period);
  const [mm, yy] = [v.period.slice(5), v.period.slice(0, 4)];
  const access = await employeesWithAccess(ctx.organizationId, [...groups.keys()], dbx);
  return dbx.transaction(async (tx) => {
    // Dépôt pris d'abord : deux appuis simultanés ne rangent pas deux fois les bulletins.
    await claimBatch(tx, b.id, "distribue");
    const created: string[] = [];
    for (const f of files) {
      const e = people.get(f.employeeId)!;
      const slug = nomFichier(`${e.lastName}-${e.firstName}`);
      const r = await uploadEmployeeFileDetailed(
        ctx,
        f.employeeId,
        {
          category: "bulletin",
          period: v.period,
          title: `Bulletin de paie ${mm}/${yy}`,
          fileName: `bulletin-${v.period}-${slug}.pdf`,
          bytes: f.bytes,
          visibleToEmployee: true,
        },
        tx,
      );
      created.push(r.id);
      if (e.userId && e.userId !== ctx.userId && access.has(f.employeeId))
        await dispatchNotification(tx, ctx.organizationId, [e.userId], {
          category: "documents_rh",
          kind: "bulletin_disponible",
          title: `Votre bulletin de paie ${deMois(label)} est disponible`,
          body: "À retrouver dans Mon planning, rubrique Documents.",
          href: "/mon-planning/documents",
          emailSansTelephone: true,
        });
    }
    await tx
      .update(schema.payslipBatches)
      .set({
        status: "distribue",
        period: v.period,
        pages,
        data: null,
        distributedCount: files.length,
        distributedBy: ctx.userId,
        distributedAt: new Date(),
      })
      .where(eq(schema.payslipBatches.id, b.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payslip_batch.distribute",
      entityType: "payslip_batch",
      entityId: b.id,
      establishmentId: b.establishmentId,
      after: {
        period: v.period,
        employees: files.length,
        pagesDistributed: files.reduce((s, f) => s + f.pages.length, 0),
        pagesSkipped: pages.filter((p) => !p.employeeId).length,
        fileIds: created,
      },
    });
    return { employees: files.length, skippedPages: pages.filter((p) => !p.employeeId).map((p) => p.page) };
  });
}

/** Annule un dépôt non distribué (mauvais fichier) : le PDF est effacé tout de suite. */
export async function cancelPayslipBatch(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  const b = await loadBatchLight(ctx, id, dbx);
  if (b.status !== "a_verifier") throw new PayslipBatchError("Ce dépôt a déjà été distribué ou annulé.");
  await dbx.transaction(async (tx) => {
    await claimBatch(tx, b.id, "annule");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payslip_batch.cancel",
      entityType: "payslip_batch",
      entityId: b.id,
      establishmentId: b.establishmentId,
    });
  });
}

/**
 * Suivi du mois, côté direction : chaque salarié sous contrat ce mois-là (ou qui a déjà un bulletin), bulletin déposé ou manquant,
 * et ouvert ou non par le salarié dans son espace (consultations tracées). Sert à répondre « je n'ai pas reçu ma fiche de paie ».
 */
export async function payslipMonthStatus(
  ctx: AccessContext,
  establishmentId: string,
  period: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!PERIOD_RE.test(period)) throw new PayslipBatchError("Mois invalide.");
  const first = `${period}-01`;
  const [y, m] = period.split("-").map(Number);
  const last = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
  const E = schema.employees,
    C = schema.employeeContracts,
    F = schema.employeeFiles;
  const underContract = await dbx
    .selectDistinct({ id: E.id })
    .from(E)
    .innerJoin(C, eq(C.employeeId, E.id))
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        lte(C.startDate, last),
        or(isNull(C.endDate), gte(C.endDate, first)),
      ),
    );
  const slips = await dbx
    .select({ id: F.id, employeeId: F.employeeId, createdAt: F.createdAt, title: F.title })
    .from(F)
    .innerJoin(E, eq(E.id, F.employeeId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        eq(F.category, "bulletin"),
        eq(F.period, period),
      ),
    );
  const ids = [...new Set([...underContract.map((r) => r.id), ...slips.map((s) => s.employeeId)])];
  if (!ids.length) return [];
  const people = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, userId: E.userId })
    .from(E)
    .where(inArray(E.id, ids));
  const fileIds = slips.map((s) => s.id);
  const userIds = people.map((p) => p.userId).filter((u): u is string => !!u);
  const views =
    fileIds.length && userIds.length
      ? await dbx
          .select({
            entityId: schema.fileDownloads.entityId,
            userId: schema.fileDownloads.userId,
            at: schema.fileDownloads.createdAt,
          })
          .from(schema.fileDownloads)
          .where(
            and(
              eq(schema.fileDownloads.organizationId, ctx.organizationId),
              eq(schema.fileDownloads.source, "employee_file"),
              inArray(schema.fileDownloads.entityId, fileIds),
              inArray(schema.fileDownloads.userId, userIds),
            ),
          )
      : [];
  const access = await employeesWithAccess(
    ctx.organizationId,
    people.map((p) => p.id),
    dbx,
  );
  return people
    .map((p) => {
      const mine = slips
        .filter((s) => s.employeeId === p.id)
        .sort((a, z) => z.createdAt.getTime() - a.createdAt.getTime());
      const seen = views
        .filter((v) => v.userId === p.userId && mine.some((s) => s.id === v.entityId))
        .map((v) => v.at)
        .sort((a, z) => a.getTime() - z.getTime());
      return {
        employeeId: p.id,
        name: `${p.lastName.toUpperCase()} ${p.firstName}`,
        hasAccount: access.has(p.id),
        slips: mine.length,
        depositedAt: mine[0]?.createdAt ?? null,
        firstViewedAt: seen[0] ?? null,
      };
    })
    .sort((a, z) => Number(a.slips > 0) - Number(z.slips > 0) || a.name.localeCompare(z.name, "fr"));
}
