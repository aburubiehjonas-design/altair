/**
 * Copie imprimable d'un PDF que pdf-lib ne sait pas ouvrir (attestation officielle protégée contre la modification, fichier
 * un peu abîmé) : ses pages sont rendues en images par Poppler. Serveur seulement. Un PDF qui demande un mot de passe, ou
 * dont l'auteur interdit l'impression, n'est jamais contourné.
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { logged } from "@/lib/fallback";
import { oneJobAtATime, runEngine, withWorkDir } from "./exec";
import { DRAWN_FILE, drawnFields } from "./slide-rewrite";

/** Pages rendues au plus pour un fichier : au-delà, il s'imprime à part. */
export const PRINT_COPY_MAX_PAGES = 40;
/** Grand côté d'une page en pixels, soit environ 200 points par pouce pour un A4. */
const LONG_SIDE = 2300;

export type PrintCopy = { pages: Uint8Array[] } | { refus: "mot_de_passe" | "impression_interdite" | "illisible" };

async function look(dir: string, file: string): Promise<{ pages: number } | Extract<PrintCopy, { refus: string }>> {
  const r = await runEngine("pdfinfo", [file], { cwd: dir });
  // 1 = le fichier ne s'ouvre pas ; un autre code (programme absent) ne dit rien du fichier.
  if (r.code > 1) throw new Error(`pdfinfo : code ${r.code}`);
  if (r.code !== 0) return { refus: /incorrect password/i.test(r.stderr) ? "mot_de_passe" : "illisible" };
  const out = r.stdout.toString("utf8");
  if (/^Encrypted:.*print:no/m.test(out)) return { refus: "impression_interdite" };
  return { pages: Number(/^Pages:\s+(\d+)/m.exec(out)?.[1] ?? 0) };
}

/** Pages en JPEG, dans l'ordre ; ou la raison pour laquelle le fichier s'imprime à part. */
export function printCopy(bytes: Uint8Array): Promise<PrintCopy> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir): Promise<PrintCopy> => {
        const file = join(dir, "document.pdf");
        await writeFile(file, bytes, { mode: 0o600 });
        const seen = await look(dir, file);
        if ("refus" in seen) return seen;
        if (!seen.pages || seen.pages > PRINT_COPY_MAX_PAGES) return { refus: "illisible" };
        await runEngine("pdftoppm", ["-q", "-jpeg", "-scale-to", String(LONG_SIDE), file, join(dir, "page")], {
          cwd: dir,
        });
        const names = (await readdir(dir))
          .filter((n) => /^page-\d+\.jpg$/.test(n))
          .sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
        // Une page manquante ne passe jamais sous silence : le fichier entier est alors cité à part.
        if (names.length !== seen.pages) return { refus: "illisible" };
        const pages: Uint8Array[] = [];
        for (const n of names) pages.push(await readFile(join(dir, n)));
        return { pages };
      }),
    "rapide",
  );
}

/**
 * Même PDF, ce qui est écrit dans ses champs et ses tampons dessiné dans la page ; null si qpdf n'y arrive pas sans rien
 * perdre. Réuni à d'autres fichiers, un formulaire perd ses champs : un Cerfa rempli s'affichait vide (C05-177).
 */
export function drawnForm(bytes: Uint8Array): Promise<Uint8Array | null> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const file = join(dir, "document.pdf");
        await writeFile(file, bytes, { mode: 0o600 });
        const drawn = await drawnFields(dir, file);
        return basename(drawn) === DRAWN_FILE ? new Uint8Array(await readFile(drawn)) : null;
      }),
    "rapide",
  );
}

/**
 * Ce qui empêche quelqu'un d'ouvrir ce PDF : un mot de passe, ou un fichier abîmé (envoi coupé). Poppler absent ou arrêté
 * par ses limites : on n'affirme rien.
 */
export async function pdfProblem(bytes: Uint8Array): Promise<"mot_de_passe" | "illisible" | null> {
  return withWorkDir(async (dir) => {
    const file = join(dir, "document.pdf");
    await writeFile(file, bytes, { mode: 0o600 });
    const seen = await look(dir, file);
    if ("pages" in seen) return seen.pages ? null : "illisible";
    return seen.refus === "impression_interdite" ? null : seen.refus;
  }).catch(logged("pdf-ouverture", null));
}
