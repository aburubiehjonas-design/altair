/**
 * Trames de contrats de l'avocat (v0.271) : les 21 CDI du porteur sont intégrées à ALTAIR (dossier `trames/cdi`, ADR-237) ;
 * une trame déposée dans l'administration ALTAIR (super-administrateur ou pôle RH & Planning) remplace celle du poste.
 * Remplissage automatique des CDI depuis la fiche salarié.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { HCR_POSITIONS } from "@/lib/team/hr";
import { TrameError, parseTrame } from "@/lib/team/contract-trames";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";
import { writeAudit } from "@/lib/services/core/audit";

type Meta = { ip: string | null };

/** Trames intégrées, lues une fois : poste de la liste → { intitulé de la trame, fichier, octets }. */
let builtIn: Map<string, { trameTitle: string; fileName: string; bytes: Uint8Array }> | null = null;
export function builtInTrames() {
  if (builtIn) return builtIn;
  const map = new Map<string, { trameTitle: string; fileName: string; bytes: Uint8Array }>();
  const dir = path.join(/* turbopackIgnore: true */ process.cwd(), "trames", "cdi");
  let names: string[] = [];
  try {
    names = readdirSync(dir)
      .filter((n) => /\.docx$/i.test(n))
      .sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    const bytes = new Uint8Array(readFileSync(path.join(dir, name)));
    try {
      const t = parseTrame(bytes);
      if (t.position && !t.unknown.length && !map.has(t.position))
        map.set(t.position, { trameTitle: t.trameTitle, fileName: name, bytes });
      else console.error(`[trames] trame intégrée ignorée : ${name}`);
    } catch (e) {
      console.error(`[trames] trame intégrée illisible : ${name}`, e);
    }
  }
  builtIn = map;
  return map;
}
const MAX_ZIP = 5_000_000,
  MAX_DOCX = 3_000_000,
  MAX_FILES = 60;

async function assertTrameManager(userId: string, dbx: DB) {
  await assertPlatformAdmin(userId, dbx);
}

export interface TrameUploadResult {
  saved: { position: string; fileName: string; note: string | null }[];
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
        entries = unzipSync(f.bytes, {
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

async function uploadTramesUnscoped(
  userId: string,
  files: { name: string; bytes: Uint8Array }[],
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<TrameUploadResult> {
  await assertTrameManager(userId, dbx);
  const result: TrameUploadResult = { saved: [], rejected: [] };
  const seen = new Set<string>();
  for (const f of docxFiles(files).sort((a, b) => a.name.localeCompare(b.name))) {
    try {
      const t = parseTrame(f.bytes);
      if (!t.position) throw new TrameError(`poste « ${t.trameTitle} » absent de la liste des postes ALTAIR`);
      if (t.unknown.length)
        throw new TrameError(`zone rouge que ALTAIR ne sait pas remplir : ${t.unknown.join(" ; ")}`);
      if (seen.has(t.position)) throw new TrameError(`deuxième trame pour ${t.position} dans cet envoi`);
      seen.add(t.position);
      await dbx.transaction(async (tx) => {
        const values = {
          position: t.position!,
          trameTitle: t.trameTitle,
          classification: t.classification,
          fileName: f.name.slice(0, 200),
          docx: Buffer.from(f.bytes),
          uploadedBy: userId,
          uploadedAt: new Date(),
        };
        await tx
          .insert(schema.platformContractTrames)
          .values(values)
          .onConflictDoUpdate({ target: schema.platformContractTrames.position, set: values });
        await writeAudit(tx, {
          organizationId: null,
          userId,
          action: "platform.contract_trame_upload",
          entityType: "platform_contract_trame",
          entityId: t.position!,
          after: { fileName: f.name, trameTitle: t.trameTitle, classification: t.classification },
          ip: meta.ip,
        });
      });
      result.saved.push({
        position: t.position,
        fileName: f.name,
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

async function deleteTrameUnscoped(userId: string, position: string, meta: Meta = { ip: null }, dbx: DB = defaultDb) {
  await assertTrameManager(userId, dbx);
  await dbx.transaction(async (tx) => {
    // Retire la trame déposée : le poste reprend la trame intégrée (ou le modèle ALTAIR).
    const del = await tx
      .delete(schema.platformContractTrames)
      .where(eq(schema.platformContractTrames.position, position))
      .returning({ id: schema.platformContractTrames.id });
    if (del.length)
      await writeAudit(tx, {
        organizationId: null,
        userId,
        action: "platform.contract_trame_delete",
        entityType: "platform_contract_trame",
        entityId: position,
        ip: meta.ip,
      });
  });
}

/** Les 21 postes de la liste, avec la trame déposée pour chacun (ou rien). */
async function listTramesUnscoped(userId: string, dbx: DB = defaultDb) {
  await assertTrameManager(userId, dbx);
  const rows = await dbx
    .select({
      position: schema.platformContractTrames.position,
      trameTitle: schema.platformContractTrames.trameTitle,
      classification: schema.platformContractTrames.classification,
      fileName: schema.platformContractTrames.fileName,
      uploadedAt: schema.platformContractTrames.uploadedAt,
    })
    .from(schema.platformContractTrames)
    .orderBy(asc(schema.platformContractTrames.position));
  const by = new Map(rows.map((r) => [r.position, r]));
  const base = builtInTrames();
  return HCR_POSITIONS.map((p, i) => {
    const b = base.get(p.label);
    return {
      number: i + 1,
      pole: p.pole,
      position: p.label,
      expected: `${p.category === "agent_maitrise" ? "Agent de maîtrise" : "Employé"} – Niveau ${p.level} – Échelon ${p.step}`,
      trame: by.get(p.label) ?? null,
      builtIn: b ? { fileName: b.fileName, trameTitle: b.trameTitle } : null,
    };
  });
}

async function downloadTrameUnscoped(userId: string, position: string, dbx: DB = defaultDb) {
  await assertTrameManager(userId, dbx);
  const [r] = await dbx
    .select({ fileName: schema.platformContractTrames.fileName, docx: schema.platformContractTrames.docx })
    .from(schema.platformContractTrames)
    .where(eq(schema.platformContractTrames.position, position));
  if (r) return { fileName: r.fileName, bytes: new Uint8Array(r.docx) };
  const b = builtInTrames().get(position);
  return b ? { fileName: b.fileName, bytes: b.bytes } : null;
}

/** Trame du poste d'un contrat : celle déposée dans l'administration, sinon la trame intégrée. */
export async function trameForPosition(position: string, dbx: DB = defaultDb) {
  const [r] = await dbx
    .select({ trameTitle: schema.platformContractTrames.trameTitle, docx: schema.platformContractTrames.docx })
    .from(schema.platformContractTrames)
    .where(eq(schema.platformContractTrames.position, position));
  if (r) return { trameTitle: r.trameTitle, bytes: new Uint8Array(r.docx) };
  const b = builtInTrames().get(position);
  return b ? { trameTitle: b.trameTitle, bytes: b.bytes } : null;
}

export const uploadTrames = (...a: Parameters<typeof uploadTramesUnscoped>) =>
  withoutTenant(() => uploadTramesUnscoped(...a));
export const deleteTrame = (...a: Parameters<typeof deleteTrameUnscoped>) =>
  withoutTenant(() => deleteTrameUnscoped(...a));
export const listTrames = (...a: Parameters<typeof listTramesUnscoped>) =>
  withoutTenant(() => listTramesUnscoped(...a));
export const downloadTrame = (...a: Parameters<typeof downloadTrameUnscoped>) =>
  withoutTenant(() => downloadTrameUnscoped(...a));
