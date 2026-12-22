/**
 * Administratif › Documents (v0.797) : dépôt d'un fichier sur une des pièces du catalogue, ou document libre. S'appuie sur
 * les documents de l'établissement (business-docs.ts : droits, confidentialité, versions gardées, audit). Une pièce tenue
 * par un module ouvert (HACCP, RH) ne se dépose pas : elle se tient dans ce module, une seule fois.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { pieceByCode, type PieceDef } from "@/lib/administratif/catalogue";
import { SERIES_PREFIX, checklistSlot } from "@/lib/business-docs/checklist";
import { viewOf } from "@/lib/modules/packs";
import {
  DocError,
  addDocumentDetailed,
  getDocument,
  updateDocumentDetailed,
  type DocFile,
} from "@/lib/services/finance/business-docs";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";

export interface DepositInput {
  establishmentId: string;
  /** Code du catalogue, ou « autre » pour un document libre. */
  piece: string;
  /** Intitulé d'un document libre. */
  title?: string | null;
  issuedOn?: string | null;
  expiresOn?: string | null;
  /** « remplacer » : le fichier en cours est rangé dans les anciennes versions ; « ajouter » : côte à côte. */
  mode?: "remplacer" | "ajouter" | null;
}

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

/** La pièce est-elle tenue par un module ouvert sur ce compte ? */
async function heldByModule(ctx: AccessContext, def: PieceDef, dbx: DB): Promise<boolean> {
  if (def.source === "affichage") return true;
  if (def.source === "document") return false;
  const [org] = await dbx
    .select({ modulePacks: schema.organizations.modulePacks })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  return viewOf(org ?? { modulePacks: null }).packs.includes(def.source);
}

export async function depositPiece(ctx: AccessContext, input: DepositInput, file: DocFile, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.manage");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!file.bytes.length) throw new DocError("Choisissez un fichier.");
  const dates = { issuedOn: input.issuedOn || null, expiresOn: input.expiresOn || null };
  if (input.piece === "autre") {
    const title = input.title?.trim() || file.fileName.replace(/\.[a-z0-9]+$/i, "");
    return addDocumentDetailed(
      ctx,
      { establishmentId: est.id, category: "autre", title, sensitivity: "confidentiel", ...dates },
      file,
      dbx,
    );
  }
  const def = pieceByCode(input.piece);
  if (!def) throw new DocError("Choisissez le document.");
  if (await heldByModule(ctx, def, dbx))
    throw new DocError(`« ${def.label} » se tient dans son module : rien à déposer ici.`);
  // Première ligne libre de la pièce, sinon remplacement ou fichier supplémentaire.
  let free: string | null = null,
    current: string | null = null;
  for (const s of def.slots) {
    const id = await currentOf(ctx, est.id, s, dbx);
    if (!id) free ??= s;
    else current ??= id;
  }
  const mode = input.mode ?? (def.many ? "ajouter" : "remplacer");
  if (current && mode === "remplacer") {
    const d = await getDocument(ctx, current, todayParis(), dbx);
    const { id } = await updateDocumentDetailed(
      ctx,
      current,
      {
        establishmentId: est.id,
        category: d.category,
        title: d.title,
        party: d.party,
        reference: d.reference,
        reminderDays: d.reminderDays,
        annualCost: d.annualCost ? d.annualCost.replace(/(\.\d{2})\d+$/, "$1") : null,
        notes: d.notes,
        sensitivity: d.sensitivity as "normal",
        ...dates,
      },
      file,
      dbx,
    );
    return { id, duplicate: null };
  }
  const code = free && (!current || mode === "ajouter") ? free : `${SERIES_PREFIX}${def.slots[0]!}`;
  const slot = checklistSlot(code)!;
  return addDocumentDetailed(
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
    dbx,
  );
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
      annualCost: d.annualCost ? d.annualCost.replace(/(\.\d{2})\d+$/, "$1") : null,
      notes: d.notes,
      sensitivity: d.sensitivity as "normal",
      issuedOn: dates.issuedOn || null,
      expiresOn: dates.expiresOn || null,
    },
    null,
    dbx,
  );
}
