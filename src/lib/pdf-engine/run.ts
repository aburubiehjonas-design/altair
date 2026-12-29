/**
 * ALTAÏR PDF : point d'entrée unique du moteur documentaire (v0.664). Serveur seulement.
 *
 * Utilisable par tous les modules (Marketing, Achats, RH, HACCP, Finance) : chacun appelle `runPdfTool` avec son propre
 * contrôle de droits avant. Le moteur : vérifie l'outil et les fichiers, passe dans la file d'attente (un traitement
 * lourd à la fois), travaille dans un dossier isolé effacé à la fin, contrôle chaque fichier produit et ne garde au
 * téléchargement que ceux qui passent le contrôle. Un fichier en échec n'est jamais proposé : son problème est expliqué.
 */
import { readFile } from "node:fs/promises";
import { safeZipName } from "@/lib/files/zip";
import { pluriel } from "@/lib/format/pluriel";
import { toolById } from "./catalog";
import { PdfEngineError, oneJobAtATime, stopIfCancelled, withWorkDir } from "./exec";
import { PDF_MAX_FILES, PDF_MAX_TOTAL_BYTES, frBytes } from "./limits";
import type { InputFile } from "./prepare";
import { qcVerdict, type CheckStatus, type QcCheck } from "./qc";
import { storeResults, type StoredFile } from "./results";
import { TOOL_RUNNERS } from "./tools";

export interface PdfToolResult {
  tool: string;
  verdict: CheckStatus;
  token: string | null;
  files: (StoredFile & { index: number })[];
  /** Fichiers produits mais refusés par le contrôle qualité (jamais téléchargeables). */
  rejected: { name: string; checks: QcCheck[] }[];
  notes: string[];
  data: unknown;
  engines: string[];
  durationMs: number;
}

/** Outils de quelques secondes même sur un gros document : ils n'attendent pas derrière une lecture OCR ou une conversion. */
export const QUICK_TOOLS = new Set([
  "fusionner",
  "diviser",
  "extraire",
  "supprimer",
  "organiser",
  "pivoter",
  "pages-blanches",
  "numeroter",
  "filigrane",
  "recadrer",
  "metadonnees",
  "modifier",
  "proteger",
  "deverrouiller",
  "changer-mot-de-passe",
  "signatures",
  "analyser",
  "extraire-pieces-jointes",
]);

/** Outils dont le mot de passe est le sujet : ils disent déjà ce qu'il devient. */
const ASKS_PASSWORD = new Set(["proteger", "deverrouiller", "changer-mot-de-passe"]);

const holds = (f: InputFile, mark: string) =>
  Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength).includes(mark);

/** Toute copie retravaillée d'un document signé perd sa signature numérique : seul l'original reçu fait foi. */
function lostSignature(toolId: string, inputs: InputFile[], kept: { mime: string }[]): string | null {
  if (toolId === "extraire-pieces-jointes" || !kept.some((o) => o.mime === "application/pdf")) return null;
  if (!inputs.some((f) => holds(f, "/ByteRange") && holds(f, "%PDF-"))) return null;
  return "Signature numérique : elle n'est plus valable dans une copie modifiée. Gardez aussi l'original signé, c'est lui qui fait foi.";
}

/** Un document à mot de passe ressort sans protection : dit à la personne avant qu'elle l'envoie. */
async function lostPassword(inputs: InputFile[], kept: { path: string }[]): Promise<string | null> {
  if (!kept.length || !inputs.some((f) => f.password && holds(f, "/Encrypt"))) return null;
  if ((await readFile(kept[0]!.path)).includes("/Encrypt")) return null;
  return `${kept.length > 1 ? "Les fichiers produits ne demandent" : "Le fichier produit ne demande"} plus de mot de passe : pour un PDF à envoyer, passez-le d'abord dans « Protéger ».`;
}

export async function runPdfTool(
  owner: { organizationId: string; userId: string },
  toolId: string,
  inputs: InputFile[],
  options: Record<string, string>,
): Promise<PdfToolResult> {
  const tool = toolById(toolId);
  const runner = TOOL_RUNNERS[toolId];
  if (!tool || !runner) throw new PdfEngineError("Outil inconnu.");
  if (inputs.length < tool.minFiles)
    throw new PdfEngineError(
      tool.minFiles > 1 ? `Choisissez au moins ${tool.minFiles} fichiers.` : "Choisissez un fichier.",
    );
  const most = Math.min(tool.maxFiles + (tool.extraImages ?? 0), PDF_MAX_FILES);
  if (inputs.length > most)
    throw new PdfEngineError(
      tool.extraImages
        ? `${pluriel(tool.extraImages, "image")} au plus.`
        : `${pluriel(most, "fichier")} au plus pour cet outil.`,
    );
  const total = inputs.reduce((s, f) => s + f.bytes.length, 0);
  if (total > PDF_MAX_TOTAL_BYTES)
    throw new PdfEngineError(`${frBytes(total)} au total, ${frBytes(PDF_MAX_TOTAL_BYTES)} au plus.`);
  // Le mot de passe saisi vaut pour tous les documents déposés (fusion, comparaison) ; il n'est jamais écrit ni journalisé.
  if (options.password) inputs = inputs.map((f) => ({ ...f, password: f.password || options.password }));
  const started = Date.now();
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const run = await runner(dir, inputs, options);
        stopIfCancelled();
        // Deux fichiers reçus sous le même nom : leurs résultats se distinguent, dans la liste comme dans l'archive.
        const used = new Set<string>();
        const kept = run.outputs
          .filter((o) => qcVerdict(o.checks) !== "echec")
          .map((o) => ({ ...o, name: safeZipName([o.name], used) }));
        const rejected = run.outputs
          .filter((o) => qcVerdict(o.checks) === "echec")
          .map((o) => ({ name: o.name, checks: o.checks }));
        const open = ASKS_PASSWORD.has(toolId) ? null : await lostPassword(inputs, kept);
        const warnings = [open, lostSignature(toolId, inputs, kept)].filter((n) => n !== null);
        const stored = kept.length ? await storeResults(owner, kept, toolId) : null;
        const all = [...kept.flatMap((o) => o.checks), ...rejected.flatMap((r) => r.checks)];
        return {
          tool: toolId,
          verdict: rejected.length ? "echec" : qcVerdict(all),
          token: stored?.token ?? null,
          files: (stored?.files ?? []).map((f, index) => ({ ...f, index })),
          rejected,
          notes: [...run.notes, ...warnings],
          data: run.data ?? null,
          engines: [...new Set(run.engines)],
          durationMs: Date.now() - started,
        };
      }),
    QUICK_TOOLS.has(toolId) ? "rapide" : "lourd",
  );
}
