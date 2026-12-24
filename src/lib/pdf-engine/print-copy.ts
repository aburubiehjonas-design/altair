/**
 * Copie imprimable d'un PDF que pdf-lib ne sait pas ouvrir (attestation officielle protégée contre la modification, fichier
 * un peu abîmé) : ses pages sont rendues en images par Poppler. Serveur seulement. Un PDF qui demande un mot de passe, ou
 * dont l'auteur interdit l'impression, n'est jamais contourné.
 */
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logged } from "@/lib/fallback";
import { oneJobAtATime, runEngine, withWorkDir } from "./exec";

/** Pages rendues au plus pour un fichier : au-delà, il s'imprime à part. */
export const PRINT_COPY_MAX_PAGES = 40;
/** Grand côté d'une page en pixels, soit environ 200 points par pouce pour un A4. */
const LONG_SIDE = 2300;

export type PrintCopy = { pages: Uint8Array[] } | { refus: "mot_de_passe" | "impression_interdite" | "illisible" };

async function look(dir: string, file: string): Promise<{ pages: number } | Extract<PrintCopy, { refus: string }>> {
  const r = await runEngine("pdfinfo", [file], { cwd: dir });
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

/** Le PDF demande-t-il un mot de passe pour s'ouvrir ? Poppler absent ou fichier abîmé : on ne l'affirme pas. */
export async function needsPassword(bytes: Uint8Array): Promise<boolean> {
  // Aucun chiffrement annoncé : rien à vérifier.
  if (!Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("/Encrypt")) return false;
  return withWorkDir(async (dir) => {
    const file = join(dir, "document.pdf");
    await writeFile(file, bytes, { mode: 0o600 });
    const seen = await look(dir, file);
    return "refus" in seen && seen.refus === "mot_de_passe";
  }).catch(logged("pdf-mot-de-passe", false));
}
