/**
 * Trames de contrats de l'établissement (v0.656, demande de Jonas du 20/12) : chaque établissement dépose ses propres
 * trames Word (un CDI par poste de la liste HCR, zones à compléter en rouge) ; rien n'est partagé, ni entre
 * établissements, ni entre restaurants. Sans trame, le CDI suit le modèle de contrat d'ALTAIR. Les trames communes de
 * l'administration ALTAIR et les 21 trames intégrées (v0.271) sont retirées partout (carte « Retirées partout »).
 *
 * Dépôt, retrait et téléchargement : `team.manage` sur l'établissement, chaque écriture tracée.
 */
import { and, asc, eq } from "drizzle-orm";
import { openZip } from "@/lib/files/unzip";
import { souffleur } from "@/lib/web/souffleur";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { HCR_POSITIONS } from "@/lib/team/hr";
import { TrameError, parseTrame } from "@/lib/team/contract-trames";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";

const T = schema.establishmentContractTrames;

const MAX_ZIP = 5_000_000,
  MAX_DOCX = 3_000_000,
  MAX_FILES = 60;

export interface TrameUploadResult {
  /** `replaced` : nom du fichier que ce dépôt remplace, ou null. */
  saved: { position: string; fileName: string; note: string | null; replaced: string | null }[];
  rejected: { fileName: string; reason: string }[];
}

/** Fichiers .docx d'un envoi (zip ou Word), dossiers ignorés, fichiers temporaires de Word exclus. */
function docxFiles(files: { name: string; bytes: Uint8Array }[]): { name: string; bytes: Uint8Array }[] {
  const out: { name: string; bytes: Uint8Array }[] = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      if (f.bytes.length > MAX_ZIP) throw new TrameError("Archive trop lourde (5 Mo au plus).");
      let entries: Record<string, Uint8Array>;
      try {
        // Audit cyber du 20/12/2026 (CX-06) : total décompressé plafonné, comme l'envoi direct de fichiers Word.
        let total = 0;
        entries = openZip(f.bytes, {
          filter: (e) => {
            if (!(/\.docx$/i.test(e.name) && !/(^|\/)(~\$|\.|__MACOSX)/.test(e.name) && e.originalSize <= MAX_DOCX))
              return false;
            total += e.originalSize;
            if (total > 40_000_000) throw new TrameError("Archive trop lourde une fois ouverte (40 Mo au plus).");
            return true;
          },
        });
      } catch (e) {
        if (e instanceof TrameError) throw e;
        throw new TrameError(`Archive illisible : ${f.name}.`);
      }
      for (const [name, bytes] of Object.entries(entries)) out.push({ name: name.split("/").pop()!, bytes });
    } else if (/\.docx$/i.test(f.name)) {
      if (f.bytes.length > MAX_DOCX) throw new TrameError(`${f.name} : fichier trop lourd (3 Mo au plus).`);
      out.push(f);
    }
  }
  if (!out.length) throw new TrameError("Aucun fichier Word (.docx) trouvé.");
  if (out.length > MAX_FILES) throw new TrameError(`Trop de fichiers (${MAX_FILES} au plus).`);
  return out;
}

/** Dépôt d'un zip ou de fichiers Word : chaque trame est contrôlée, puis remplace celle du même poste dans l'établissement. */
export async function uploadTrames(
  ctx: AccessContext,
  establishmentId: string,
  files: { name: string; bytes: Uint8Array }[],
  dbx: DB = defaultDb,
): Promise<TrameUploadResult> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const result: TrameUploadResult = { saved: [], rejected: [] };
  const seen = new Set<string>();
  const souffle = souffleur();
  for (const f of docxFiles(files).sort((a, b) => a.name.localeCompare(b.name))) {
    // Soixante contrats se lisent l'un après l'autre : les pages des autres personnes passent entre deux.
    await souffle();
    try {
      const t = parseTrame(f.bytes);
      if (!t.position) throw new TrameError(`poste « ${t.trameTitle} » absent de la liste des postes ALTAIR`);
      if (t.unknown.length)
        throw new TrameError(`zone rouge que ALTAIR ne sait pas remplir : ${t.unknown.join(" ; ")}`);
      if (seen.has(t.position)) throw new TrameError(`deuxième trame pour ${t.position} dans cet envoi`);
      seen.add(t.position);
      const replaced = await dbx.transaction(async (tx) => {
        const [before] = await tx
          .select({ fileName: T.fileName, trameTitle: T.trameTitle, uploadedAt: T.uploadedAt })
          .from(T)
          .where(
            and(
              eq(T.organizationId, ctx.organizationId),
              eq(T.establishmentId, establishmentId),
              eq(T.position, t.position!),
            ),
          )
          .for("update");
        const values = {
          organizationId: ctx.organizationId,
          establishmentId,
          position: t.position!,
          trameTitle: t.trameTitle,
          classification: t.classification,
          fileName: f.name.slice(0, 200),
          docx: Buffer.from(f.bytes),
          uploadedBy: ctx.userId,
          uploadedAt: new Date(),
        };
        const [row] = await tx
          .insert(T)
          .values(values)
          .onConflictDoUpdate({ target: [T.establishmentId, T.position], set: values })
          .returning({ id: T.id });
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "contract_trame.upload",
          entityType: "contract_trame",
          entityId: row!.id,
          establishmentId,
          before: before ?? null,
          after: { position: t.position, fileName: f.name, trameTitle: t.trameTitle, classification: t.classification },
        });
        return before?.fileName ?? null;
      });
      result.saved.push({
        position: t.position,
        fileName: f.name,
        replaced,
        note:
          [
            t.trameTitle !== t.position
              ? `intitulé de la trame « ${t.trameTitle} », le contrat écrira « ${t.position} »`
              : null,
            t.classificationMismatch
              ? `la trame indique ${t.classification}, le contrat écrira ${t.classificationMismatch}`
              : null,
            t.baseHours && t.baseHours !== "42" ? `trame sur ${t.baseHours} h` : null,
          ]
            .filter(Boolean)
            .join(" ; ") || null,
      });
    } catch (e) {
      if (!(e instanceof TrameError)) throw e;
      result.rejected.push({ fileName: f.name, reason: e.message });
    }
  }
  return result;
}

/** Retire la trame d'un poste : ce poste reprend le modèle de contrat d'ALTAIR. */
export async function deleteTrame(ctx: AccessContext, establishmentId: string, position: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const del = await tx
      .delete(T)
      .where(
        and(eq(T.organizationId, ctx.organizationId), eq(T.establishmentId, establishmentId), eq(T.position, position)),
      )
      .returning({ id: T.id, fileName: T.fileName });
    if (del.length)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract_trame.delete",
        entityType: "contract_trame",
        entityId: del[0]!.id,
        establishmentId,
        before: { position, fileName: del[0]!.fileName },
      });
  });
}

/** Les postes de la liste, avec la trame déposée par l'établissement pour chacun (ou rien). */
export async function listTrames(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select({
      position: T.position,
      trameTitle: T.trameTitle,
      classification: T.classification,
      fileName: T.fileName,
      uploadedAt: T.uploadedAt,
    })
    .from(T)
    .where(and(eq(T.organizationId, ctx.organizationId), eq(T.establishmentId, establishmentId)))
    .orderBy(asc(T.position));
  const by = new Map(rows.map((r) => [r.position, r]));
  return HCR_POSITIONS.map((p, i) => ({
    number: i + 1,
    pole: p.pole,
    position: p.label,
    expected: `${p.category === "agent_maitrise" ? "Agent de maîtrise" : "Employé"} – Niveau ${p.level} – Échelon ${p.step}`,
    trame: by.get(p.label) ?? null,
  }));
}

/** Fichier Word déposé pour un poste (pour le relire ou le corriger). */
export async function downloadTrame(
  ctx: AccessContext,
  establishmentId: string,
  position: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [r] = await dbx
    .select({ fileName: T.fileName, docx: T.docx })
    .from(T)
    .where(
      and(eq(T.organizationId, ctx.organizationId), eq(T.establishmentId, establishmentId), eq(T.position, position)),
    );
  return r ? { fileName: r.fileName, bytes: new Uint8Array(r.docx) } : null;
}

/** Trame du poste d'un contrat, dans l'établissement du salarié ; rien = modèle de contrat d'ALTAIR. */
export async function trameForPosition(
  organizationId: string,
  establishmentId: string,
  position: string,
  dbx: DB = defaultDb,
) {
  const [r] = await dbx
    .select({ trameTitle: T.trameTitle, docx: T.docx })
    .from(T)
    .where(and(eq(T.organizationId, organizationId), eq(T.establishmentId, establishmentId), eq(T.position, position)));
  return r ? { trameTitle: r.trameTitle, bytes: new Uint8Array(r.docx) } : null;
}
