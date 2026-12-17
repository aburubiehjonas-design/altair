/**
 * Pièces de l'établissement (v0.155) : liste prête à remplir dans Documents, un fichier déposé par ligne.
 *
 * Règles (CLAUDE.md) :
 * - documents.view pour lire, documents.manage pour déposer ; filtrage organization_id et requireEstablishment (via les services
 *   Documents et Conformité réutilisés) ; chaque écriture est auditée par ces services.
 * - Le dépôt crée le document (catégorie, intitulé et ligne fixés par la liste) ou le met à jour : nouvelle version du fichier,
 *   ou renouvellement si une échéance plus lointaine est lue ou saisie (l'ancien est archivé, rien n'est effacé).
 * - Dates lues dans le PDF seulement quand un mot les annonce (date-detect.ts) ; elles sont signalées « à vérifier ».
 * - Si la ligne correspond au référentiel de conformité et que l'utilisateur peut gérer la conformité, le fichier devient le
 *   justificatif de cette ligne : c'est l'utilisateur qui l'a déposé à cet endroit. Rien n'active une obligation.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { CHECKLIST, checklistSlot, slotState, type SlotState } from "@/lib/business-docs/checklist";
import { canReadSensitivity, categorySensitivity, dueState } from "@/lib/business-docs/rules";
import { detectDocumentDates } from "@/lib/business-docs/date-detect";
import {
  DocError,
  addDocumentDetailed,
  renewDocumentDetailed,
  updateDocumentDetailed,
  type DuplicateInfo,
} from "@/lib/services/finance/business-docs";
import { setComplianceItem } from "@/lib/services/compliance/compliance";
import { requireEstablishment } from "@/lib/services/core/scope";

const B = schema.businessDocuments;
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Liste par rubrique, avec le document en cours de chaque ligne et son état au jour. */
export async function checklistBoard(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "documents.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      id: B.id,
      code: B.checklistCode,
      title: B.title,
      expiresOn: B.expiresOn,
      issuedOn: B.issuedOn,
      reminderDays: B.reminderDays,
      fileName: B.fileName,
      size: B.size,
      sensitivity: B.sensitivity,
      notes: B.notes,
    })
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, est.id),
        isNull(B.archivedAt),
        isNotNull(B.checklistCode),
      ),
    );
  const groups = CHECKLIST.map((g) => ({
    code: g.code,
    label: g.label,
    slots: g.slots.map((slot) => {
      const readable = canReadSensitivity(ctx, categorySensitivity(slot.category));
      const r = rows.find((x) => x.code === slot.code) ?? null;
      const doc =
        r && canReadSensitivity(ctx, r.sensitivity)
          ? { ...r, hasFile: !!r.fileName && r.size !== null, due: dueState(r.expiresOn, r.reminderDays, today) }
          : null;
      const state: SlotState = slotState(slot, doc ? { hasFile: doc.hasFile, due: doc.due.state } : null);
      return { slot, readable, doc, state };
    }),
  }));
  const all = groups.flatMap((g) => g.slots).filter((s) => !s.slot.generated && s.readable);
  return {
    establishment: { id: est.id, name: est.name },
    groups,
    counts: {
      total: all.length,
      fourni: all.filter((s) => s.state === "fourni" || s.state === "bientot").length,
      echu: all.filter((s) => s.state === "echu").length,
      bientot: all.filter((s) => s.state === "bientot").length,
    },
  };
}

export type DepositInput = {
  establishmentId: string;
  slot: string;
  fileName: string;
  bytes: Uint8Array;
  expiresOn?: string | null;
};
export type DepositResult = {
  id: string;
  expiresOn: string | null;
  issuedOn: string | null;
  dateSource: "saisie" | "document" | "aucune";
  readable: boolean;
  linked: string | null;
  duplicate: DuplicateInfo;
  renewed: boolean;
};

/** Dépose un fichier sur une ligne : création, nouvelle version ou renouvellement, puis justificatif de conformité. */
export async function depositChecklistFile(
  ctx: AccessContext,
  input: DepositInput,
  today: string,
  dbx: DB = defaultDb,
): Promise<DepositResult> {
  assertPermission(ctx, "documents.manage");
  const slot = checklistSlot(input.slot);
  if (!slot || slot.generated) throw new DocError("Ligne de la liste inconnue.");
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!input.bytes.length) throw new DocError("Choisissez un fichier (PDF ou photo).");
  const typed = input.expiresOn?.trim() || null;
  if (typed && !/^\d{4}-\d{2}-\d{2}$/.test(typed)) throw new DocError("Échéance invalide.");
  const detected = detectDocumentDates(input.bytes);
  const expiresOn = typed ?? detected.expiresOn;
  const dateSource = typed ? "saisie" : detected.expiresOn ? "document" : "aucune";
  const note =
    dateSource === "document" ? `Échéance lue automatiquement dans le fichier (${fr(expiresOn!)}) : à vérifier.` : null;
  const file = { fileName: input.fileName, bytes: input.bytes };

  const [current] = await dbx
    .select()
    .from(B)
    .where(
      and(
        eq(B.organizationId, ctx.organizationId),
        eq(B.establishmentId, est.id),
        eq(B.checklistCode, slot.code),
        isNull(B.archivedAt),
      ),
    );
  let id: string,
    duplicate: DuplicateInfo,
    renewed = false;
  if (!current) {
    ({ id, duplicate } = await addDocumentDetailed(
      ctx,
      {
        establishmentId: est.id,
        category: slot.category,
        title: slot.label,
        issuedOn: detected.issuedOn && (!expiresOn || detected.issuedOn <= expiresOn) ? detected.issuedOn : null,
        expiresOn,
        notes: note,
        checklistCode: slot.code,
      },
      file,
      dbx,
    ));
  } else if (expiresOn && current.expiresOn && expiresOn > current.expiresOn) {
    ({ id, duplicate } = await renewDocumentDetailed(
      ctx,
      current.id,
      { expiresOn, issuedOn: detected.issuedOn && detected.issuedOn <= expiresOn ? detected.issuedOn : null },
      file,
      dbx,
    ));
    renewed = true;
  } else {
    const keepExpiry = expiresOn ?? current.expiresOn;
    const issuedOn =
      detected.issuedOn && (!keepExpiry || detected.issuedOn <= keepExpiry) ? detected.issuedOn : current.issuedOn;
    ({ id, duplicate } = await updateDocumentDetailed(
      ctx,
      current.id,
      {
        establishmentId: current.establishmentId,
        category: current.category,
        title: current.title,
        party: current.party,
        reference: current.reference,
        issuedOn: issuedOn && (!keepExpiry || issuedOn <= keepExpiry) ? issuedOn : null,
        expiresOn: keepExpiry,
        reminderDays: current.reminderDays,
        annualCost: current.annualCost ? String(Number(current.annualCost)) : null,
        notes: note ?? current.notes,
        noticeOn: current.noticeOn && keepExpiry && current.noticeOn > keepExpiry ? null : current.noticeOn,
      },
      file,
      dbx,
    ));
  }
  const [saved] = await dbx
    .select({ expiresOn: B.expiresOn, issuedOn: B.issuedOn })
    .from(B)
    .where(and(eq(B.id, id), eq(B.organizationId, ctx.organizationId)));

  // Justificatif de la ligne du référentiel : seulement si l'utilisateur gère la conformité.
  let linked: string | null = null;
  if (slot.obligation && hasPermission(ctx, "compliance.manage")) {
    await setComplianceItem(
      ctx,
      {
        establishmentId: est.id,
        obligationCode: slot.obligation,
        status: "verifie",
        documentId: id,
        note: "Déposé depuis « Pièces de l'établissement »",
      },
      dbx,
    );
    linked = slot.obligation;
  }
  return {
    id,
    expiresOn: saved?.expiresOn ?? null,
    issuedOn: saved?.issuedOn ?? null,
    dateSource,
    readable: detected.readable,
    linked,
    duplicate,
    renewed,
  };
}

/** Lignes fournies d'un établissement, pour la page Conformité (sans contenu). */
export async function checklistSummary(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  if (!hasPermission(ctx, "documents.view") || !establishmentIds.length)
    return new Map<string, { total: number; fourni: number; echu: number; bientot: number }>();
  const out = new Map<string, { total: number; fourni: number; echu: number; bientot: number }>();
  for (const e of establishmentIds) out.set(e, (await checklistBoard(ctx, e, today, dbx)).counts);
  return out;
}
