/**
 * Structure d'un PDF vérifiée par qpdf. `--check` décode chaque image puis la recompresse pour rien : 50 s pour 40 pages
 * scannées. Au-delà d'un certain poids d'images, la même lecture complète est faite sans recompression (2 s). Serveur seulement.
 */
import { parseQpdfJson } from "./qpdf-json";
import { runEngine } from "./exec";
import { parseCheckOutput } from "./parse";

type PageJson = { contents?: string[]; images?: { object?: string | null; width?: number; height?: number }[] };
type Structure = ReturnType<typeof parseCheckOutput>;

/** Points d'image au-delà desquels `--check` prendrait plus de trois secondes. */
const HEAVY_PIXELS = 20_000_000;

/** Points de toutes les images, une image partagée par plusieurs pages ne comptant qu'une fois. Règle pure. */
export function imagePixels(pages: PageJson[]): number {
  const seen = new Map<string, number>();
  for (const [n, p] of pages.entries())
    for (const [k, i] of (p.images ?? []).entries())
      seen.set(i.object ?? `${n}-${k}`, (i.width ?? 0) * (i.height ?? 0));
  return [...seen.values()].reduce((s, v) => s + v, 0);
}

/** Un flux illisible n'est qu'un avertissement pour une image, mais le contenu d'une page perdu est un fichier abîmé. Règle pure. */
export function withLostContent(found: Structure, pages: PageJson[]): Structure {
  const contents = new Set(pages.flatMap((p) => p.contents ?? []).map((ref) => ref.replace(/ R$/, "")));
  const lost = found.messages.some((m) => {
    const id = /error decoding stream data for object (\d+ \d+)/.exec(m)?.[1];
    return id !== undefined && contents.has(id);
  });
  return lost ? { ...found, state: "abimee" } : found;
}

export async function checkStructure(dir: string, file: string, pw: string[]): Promise<Structure> {
  const read = async (args: string[]) => {
    const r = await runEngine("qpdf", [...pw, ...args], { cwd: dir, maxOutputBytes: 8 * 1024 * 1024 });
    return parseCheckOutput(r.code, `${r.stdout.toString("utf8")}\n${r.stderr}`);
  };
  const list = await runEngine("qpdf", [...pw, "--json=2", "--json-key=pages", file], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  let pages: PageJson[] = [];
  try {
    pages = (await parseQpdfJson<{ pages?: PageJson[] }>(list.stdout)).pages ?? [];
  } catch {
    // Liste illisible : contrôle complet, qui dira pourquoi.
  }
  if (imagePixels(pages) <= HEAVY_PIXELS) return read(["--check", file]);
  return withLostContent(
    await read(["--decode-level=all", "--compress-streams=n", "--object-streams=disable", file, "/dev/null"]),
    pages,
  );
}
