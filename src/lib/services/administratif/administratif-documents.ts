/**
 * Administratif › Documents (v0.797) : dépôt d'un fichier sur une des pièces du catalogue, ou document libre. S'appuie sur
 * les documents de l'établissement (business-docs.ts : droits, confidentialité, versions gardées, audit). Une pièce tenue
 * par un module ouvert (HACCP, RH) ne se dépose pas : elle se tient dans ce module, une seule fois.
 */
import { packsOuverts } from "@/lib/services/account/module-packs";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { isSafetyReport, type ResultCode } from "@/lib/admin/safety";
import { PIECES, pieceByCode, type PieceDef } from "@/lib/administratif/catalogue";
import { SERIES_PREFIX, baseCode, checklistSlot } from "@/lib/business-docs/checklist";
import { DocError, fileSha256, type DocFile } from "@/lib/services/finance/business-docs-commun";
import { addDocumentDetailed, type DuplicateInfo, updateDocumentDetailed } from "@/lib/services/finance/business-docs";
import { getDocument } from "@/lib/services/finance/business-docs-lecture";
import { logged } from "@/lib/fallback";
import { noteDepositResult } from "@/lib/services/compliance/registers-corrections";
import { type DocumentBefore, noteDepositedControls } from "@/lib/services/compliance/registers-controles";
import { readableLevels } from "@/lib/business-docs/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { todayParis } from "@/lib/web/scope";

export interface DepositInput {
  establishmentId: string;
  /** Code du catalogue, « autre » pour un document libre, « doc:<id> » pour renouveler un document libre déjà déposé. */
  piece: string;
  /** Intitulé d'un document libre. */
  title?: string | null;
  issuedOn?: string | null;
  expiresOn?: string | null;
  /** « remplacer » : le fichier en cours est rangé dans les anciennes versions ; « ajouter » : côte à côte ;
   * « suite » : celui de `replaceId` vaut encore, le nouveau prendra sa place à l'échéance. */
  mode?: "remplacer" | "ajouter" | "suite" | null;
  /** Document à remplacer, ou dont voici la suite, quand la pièce en a plusieurs ; sans lui, le premier. */
  replaceId?: string | null;
  /** Résultat écrit sur le rapport d'un contrôle, noté au registre de sécurité (C06-423). */
  result?: string | null;
}

/** Montant relu de la base (4 décimales) au format saisi (2). */
const cost = (v: string | null) => (v ? v.replace(/(\.\d{2})\d+$/, "$1") : null);
/** La date de préavis est gardée ; elle ne tombe que si la nouvelle échéance la rend impossible. */
const keptNotice = (noticeOn: string | null, expiresOn: string | null) =>
  noticeOn && expiresOn && noticeOn > expiresOn ? null : noticeOn;
/**
 * Contrat renouvelé : une date de préavis déjà passée était celle de l'ancienne échéance. Gardée, elle signalait « date de
 * préavis passée » pendant toute la durée du nouveau contrat (C05-080).
 */
const endedNotice = (old: { noticeOn: string | null; expiresOn: string | null }, expiresOn: string | null) =>
  !!old.noticeOn && old.noticeOn < todayParis() && !!expiresOn && expiresOn > (old.expiresOn ?? old.noticeOn);

async function currentOf(ctx: AccessContext, establishmentId: string, slot: string, dbx: DB) {
  const B = schema.businessDocuments;
  const [d] = await dbx
    .select({ id: B.id })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, establishmentId),
        eq(B.checklistCode, slot),
        isNull(B.archivedAt),
      ),
    );
  return d?.id ?? null;
}

/**
 * Un contrôle déjà fait porte une date passée : une date future le disait « À jour » à tort (C06-073). Même règle pour une
 * pièce qui vieillit, comme le Kbis : 2062 tapé pour 2026 la laissait « Prête » pendant des années (C05-094).
 */
function pastControl(
  category: string,
  { issuedOn, expiresOn }: { issuedOn?: string | null; expiresOn?: string | null },
  code: string | null,
) {
  const far = category === "controle" ? yearTooFar(issuedOn || todayParis(), expiresOn) : null;
  if (far) throw new DocError(far);
  if (!issuedOn || issuedOn <= todayParis()) return;
  if (category === "controle")
    throw new DocError("La date du contrôle est dans le futur : indiquez la date du passage, écrite sur le rapport.");
  if (PIECES.some((p) => p.maxAgeDays && p.slots.includes(baseCode(code) ?? "")))
    throw new DocError("La date du document est dans le futur : indiquez la date écrite dessus.");
}

/** Le registre de sécurité suit le rapport aussitôt. S'il échoue, le fichier reste rangé : le registre le reprend à son ouverture. */
async function noteControl(
  ctx: AccessContext,
  establishmentId: string,
  category: string,
  dbx: DB,
  before?: DocumentBefore,
) {
  if (category === "controle")
    await noteDepositedControls(ctx, establishmentId, dbx, before).catch(logged("registre-depot", 0));
}

/** La pièce est-elle tenue par un module ouvert sur ce compte ? */
async function heldByModule(ctx: AccessContext, def: PieceDef, dbx: DB): Promise<boolean> {
  if (def.source === "affichage") return true;
  if (def.source === "document" || def.source === "registre") return false;
  return (await packsOuverts(ctx.organizationId, dbx)).includes(def.source);
}

/**
 * Le fichier déjà en place, déposé avec une nouvelle échéance : l'ancien papier serait compté valable jusqu'à cette date
 * (C05-154). Un ancien fichier repris (retour en arrière) passe, et l'écran le signale.
 */
function alreadyThere(d: Awaited<ReturnType<typeof getDocument>>, file: DocFile): boolean {
  const sha = fileSha256(file.bytes);
  if (d.sha256 === sha)
    throw new DocError(
      "Ce fichier est déjà celui en place. Choisissez le nouveau document, ou corrigez les dates avec « Modifier ».",
    );
  return d.fileVersions.some((v) => v.sha256 === sha);
}

/** Range le nouveau fichier et ses dates sur un document déjà là ; l'ancien fichier rejoint ses anciennes versions. */
async function renew(
  ctx: AccessContext,
  establishmentId: string,
  id: string,
  fits: (d: Awaited<ReturnType<typeof getDocument>>) => boolean,
  dates: { issuedOn: string | null; expiresOn: string | null },
  file: DocFile,
  tx: DB,
) {
  const d = await getDocument(ctx, id, todayParis(), tx);
  // Archivé ou changé de pièce pendant la saisie : on ne range jamais le fichier sur un autre papier que celui choisi.
  if (d.archivedAt || d.establishmentId !== establishmentId || !fits(d))
    throw new DocError("Le document à remplacer n'est plus là : rechargez la page, puis choisissez à nouveau.");
  pastControl(d.category, dates, d.checklistCode);
  const again = alreadyThere(d, file);
  const noticeEnded = endedNotice(d, dates.expiresOn);
  const { duplicate } = await updateDocumentDetailed(
    ctx,
    id,
    {
      establishmentId,
      category: d.category,
      title: d.title,
      party: d.party,
      reference: d.reference,
      reminderDays: d.reminderDays,
      annualCost: cost(d.annualCost),
      notes: d.notes,
      sensitivity: d.sensitivity as "normal",
      ...dates,
      noticeOn: noticeEnded ? null : keptNotice(d.noticeOn, dates.expiresOn),
    },
    file,
    tx,
  );
  return { id, duplicate: duplicate ?? (again ? { id, title: d.title } : null), noticeEnded, category: d.category };
}

/** Résultat choisi au dépôt. Le fichier est déjà rangé : un résultat refusé ne le fait pas perdre, l'écran dit qu'il reste à noter. */
async function notedResult(ctx: AccessContext, documentId: string, input: DepositInput, dbx: DB) {
  if (!input.result) return undefined;
  if (!input.issuedOn) return null;
  return noteDepositResult(ctx, documentId, input.issuedOn, input.result, dbx).catch(logged("registre-resultat", null));
}

type Deposited = {
  id: string;
  duplicate: DuplicateInfo;
  noticeEnded: boolean;
  /** Résultat noté au registre ; null s'il a été choisi sans pouvoir être noté ; absent si rien n'a été choisi. */
  noted?: ResultCode | null;
};

export async function depositPiece(
  ctx: AccessContext,
  input: DepositInput,
  file: DocFile,
  dbx: DB = defaultDb,
): Promise<Deposited> {
  assertPermission(ctx, "documents.manage");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!file.bytes.length) throw new DocError("Choisissez un fichier.");
  const dates = { issuedOn: input.issuedOn || null, expiresOn: input.expiresOn || null };
  if (input.piece === "autre") {
    const title =
      (input.title?.trim() || file.fileName.replace(/\.[a-z0-9]+$/i, "")).slice(0, 120).trim() || "Document";
    const free = await addDocumentDetailed(
      ctx,
      { establishmentId: est.id, category: "autre", title, sensitivity: "confidentiel", ...dates },
      file,
      dbx,
    );
    return { ...free, noticeEnded: false };
  }
  if (input.piece.startsWith("doc:")) {
    const { category, ...done } = await dbx.transaction((tx) =>
      renew(ctx, est.id, input.piece.slice(4), () => true, dates, file, tx),
    );
    // Contrôle rangé en document libre : son rappel s'éteint aussi dès le dépôt (C06-345).
    await noteControl(ctx, est.id, category, dbx);
    return { ...done, noted: category === "controle" ? await notedResult(ctx, done.id, input, dbx) : undefined };
  }
  const def = pieceByCode(input.piece);
  if (!def) throw new DocError("Choisissez le document.");
  if (await heldByModule(ctx, def, dbx))
    throw new DocError(`« ${def.label} » se tient dans son module : rien à déposer ici.`);
  pastControl(checklistSlot(def.slots[0]!)?.category ?? "", dates, def.slots[0]!);
  const done = await dbx.transaction(async (tx) => {
    // Un dépôt à la fois par établissement : au même instant, le second voit la ligne prise et range une nouvelle version.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`depot:${est.id}`}))`);
    // Première ligne libre de la pièce, sinon remplacement ou fichier supplémentaire.
    let free: string | null = null,
      current: string | null = null;
    for (const s of def.slots) {
      const id = await currentOf(ctx, est.id, s, tx);
      if (!id) free ??= s;
      else current ??= id;
    }
    const mode = input.mode ?? (def.many ? "ajouter" : "remplacer");
    if (mode === "remplacer" && input.replaceId) current = input.replaceId;
    if (mode === "suite") return follow(ctx, est.id, input.replaceId ?? "", def.slots, dates, file, tx);
    if (current && mode === "remplacer")
      return renew(ctx, est.id, current, (d) => def.slots.includes(baseCode(d.checklistCode) ?? ""), dates, file, tx);
    const code = free && (!current || mode === "ajouter") ? free : `${SERIES_PREFIX}${def.slots[0]!}`;
    const slot = checklistSlot(code)!;
    const added = await addDocumentDetailed(
      ctx,
      {
        establishmentId: est.id,
        category: slot.category,
        title: slot.label,
        sensitivity: slot.sensitivity ?? "",
        checklistCode: code,
        ...dates,
      },
      file,
      tx,
    );
    return { ...added, noticeEnded: false };
  });
  await noteControl(ctx, est.id, checklistSlot(def.slots[0]!)?.category ?? "", dbx);
  return { ...done, noted: isSafetyReport(def.slots) ? await notedResult(ctx, done.id, input, dbx) : undefined };
}

/**
 * Suite d'un papier encore valable, déposée en avance : elle reprend son nom et son prestataire et se range à côté. Les
 * deux restent au dossier et le rappel de l'ancien s'arrête (`stillCurrent`) (C05-105).
 */
async function follow(
  ctx: AccessContext,
  establishmentId: string,
  id: string,
  slots: readonly string[],
  dates: { issuedOn: string | null; expiresOn: string | null },
  file: DocFile,
  dbx: DB,
) {
  const old = await getDocument(ctx, id, todayParis(), dbx);
  const base = baseCode(old.checklistCode);
  if (old.establishmentId !== establishmentId || old.archivedAt || !base || !slots.includes(base))
    throw new DocError("Ce document n'existe plus : rechargez la page.");
  if (!old.expiresOn || !dates.expiresOn || dates.expiresOn <= old.expiresOn)
    throw new DocError("L'échéance de la suite doit être après celle du document actuel.");
  alreadyThere(old, file);
  const added = await addDocumentDetailed(
    ctx,
    {
      establishmentId,
      category: old.category,
      title: old.title,
      party: old.party,
      reference: old.reference,
      reminderDays: old.reminderDays,
      sensitivity: old.sensitivity as "normal",
      checklistCode: `${SERIES_PREFIX}${base}`,
      ...dates,
    },
    file,
    dbx,
  );
  return { ...added, noticeEnded: false };
}

/** Corrige les dates d'un document déposé (sans toucher au fichier). */
export async function setDocumentDates(
  ctx: AccessContext,
  id: string,
  dates: { issuedOn?: string | null; expiresOn?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "documents.manage");
  const d = await getDocument(ctx, id, todayParis(), dbx);
  pastControl(d.category, dates, d.checklistCode);
  await updateDocumentDetailed(
    ctx,
    id,
    {
      establishmentId: d.establishmentId,
      category: d.category,
      title: d.title,
      party: d.party,
      reference: d.reference,
      reminderDays: d.reminderDays,
      annualCost: cost(d.annualCost),
      notes: d.notes,
      sensitivity: d.sensitivity as "normal",
      issuedOn: dates.issuedOn || null,
      expiresOn: dates.expiresOn || null,
      noticeOn: keptNotice(d.noticeOn, dates.expiresOn || null),
    },
    null,
    dbx,
  );
  await noteControl(ctx, d.establishmentId, d.category, dbx, { ...d, documentId: d.id });
}

export interface DocumentEdit {
  title: string;
  party?: string | null;
  reference?: string | null;
  issuedOn?: string | null;
  expiresOn?: string | null;
  noticeOn?: string | null;
  reminderDays: string | number;
  annualCost?: string | null;
  notes?: string | null;
}

/** Modifie la fiche d'un document (sans toucher au fichier, à sa pièce ni à sa confidentialité). */
export async function editDocument(ctx: AccessContext, id: string, input: DocumentEdit, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const d = await getDocument(ctx, id, todayParis(), dbx);
  pastControl(d.category, input, d.checklistCode);
  // Contrat reconduit sans nouveau papier : seule l'échéance change, l'ancien préavis tombe comme au dépôt (C05-085).
  // Première échéance saisie, ou préavis corrigé à la main : la date indiquée est gardée.
  const noticeEnded =
    !!d.expiresOn && (input.noticeOn || null) === d.noticeOn && endedNotice(d, input.expiresOn || null);
  await updateDocumentDetailed(
    ctx,
    id,
    {
      ...input,
      noticeOn: noticeEnded ? null : input.noticeOn,
      // Case vidée : le délai en place est gardé (0 veut dire « le jour même »).
      reminderDays: String(input.reminderDays).trim() === "" ? d.reminderDays : input.reminderDays,
      establishmentId: d.establishmentId,
      category: d.category,
      sensitivity: d.sensitivity as "normal",
    },
    null,
    dbx,
  );
  await noteControl(ctx, d.establishmentId, d.category, dbx, { ...d, documentId: d.id });
  return { noticeEnded };
}

export interface DocumentExtra {
  annualCost: string | null;
  notes: string | null;
  versions: { id: string; versionNo: number; fileName: string; replacedOn: string }[];
}

/** Ce que la page Documents montre en plus de l'état : montant, notes et anciennes versions, par document en cours. */
export async function documentExtras(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Map<string, DocumentExtra>> {
  assertPermission(ctx, "documents.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const B = schema.businessDocuments,
    V = schema.businessDocumentVersions;
  const scope = and(
    eq(B.organizationId, ctx.organizationId),
    eq(B.establishmentId, est.id),
    inArray(B.sensitivity, readableLevels(ctx)),
  );
  const [docs, versions] = await Promise.all([
    dbx.select({ id: B.id, annualCost: B.annualCost, notes: B.notes }).from(B).where(scope),
    dbx
      .select({
        id: V.id,
        documentId: V.documentId,
        versionNo: V.versionNo,
        fileName: V.fileName,
        replacedAt: V.replacedAt,
      })
      .from(V)
      .innerJoin(B, eq(B.id, V.documentId))
      .where(and(scope, eq(V.organizationId, ctx.organizationId)))
      .orderBy(desc(V.versionNo)),
  ]);
  const out = new Map<string, DocumentExtra>(
    docs.map((d) => [d.id, { annualCost: cost(d.annualCost), notes: d.notes, versions: [] }]),
  );
  for (const { documentId, replacedAt, ...x } of versions)
    out.get(documentId)?.versions.push({ ...x, replacedOn: todayParis(replacedAt) });
  return out;
}
