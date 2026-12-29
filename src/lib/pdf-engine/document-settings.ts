/**
 * AltairPDF, « Compresser » : ce que Ghostscript oublie en réécrivant un document (chantier 20, tour 82). Serveur seulement.
 *
 * La langue (sans elle, un lecteur d'écran lit le français avec l'accent anglais) et la façon d'ouvrir le document sont
 * remises dans la copie. Les repères de lecture et la marque d'archivage, eux, ne se remettent pas : ils sont signalés.
 */
import { rename, writeFile } from "node:fs/promises";
import { runEngine } from "./exec";
import { parseQpdfJson } from "./qpdf-json";

type Dict = Record<string, unknown>;
type Answer = { qpdf?: [{ maxobjectid?: number }, Record<string, { value?: unknown }>] };

const SIMPLE = ["/Lang", "/PageLayout", "/PageMode"];
const REF = /^(\d+) (\d+) R$/;

export type DocumentSettings = {
  /** Réglages à remettre dans la copie, tels que qpdf les écrit. */
  kept: Dict;
  /** Repères de lecture (titres, paragraphes, tableaux) pour les lecteurs d'écran. */
  tagged: boolean;
  /** Format d'archivage PDF/A. */
  archive: boolean;
};

const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
/** Valeur sans renvoi vers un autre objet : elle garde son sens dans un autre fichier. */
const plain = (v: unknown): boolean =>
  Array.isArray(v)
    ? v.length <= 100 && v.every((x) => !Array.isArray(x) && plain(x))
    : !isDict(v) && !(typeof v === "string" && REF.test(v));

function reader(dir: string, path: string) {
  let last = 0;
  const get = async (object: string) => {
    const r = await runEngine("qpdf", ["--json=2", "--json-key=qpdf", `--json-object=${object}`, path], { cwd: dir });
    if (r.code !== 0 && r.code !== 3) return null;
    const [head, found] = (await parseQpdfJson<Answer>(r.stdout)).qpdf ?? [];
    last = head?.maxobjectid ?? 0;
    return Object.values(found ?? {})[0]?.value ?? null;
  };
  /** Suit un seul renvoi. */
  const follow = async (v: unknown) => {
    const ref = typeof v === "string" ? REF.exec(v) : null;
    return ref ? get(`${ref[1]},${ref[2]}`) : v;
  };
  const root = async () => {
    const trailer = await get("trailer");
    const ref = isDict(trailer) ? trailer["/Root"] : null;
    const value = await follow(ref);
    return typeof ref === "string" && isDict(value) ? { ref, value } : null;
  };
  return { follow, root, last: () => last };
}

export async function readSettings(dir: string, path: string): Promise<DocumentSettings> {
  const from = reader(dir, path);
  const root = (await from.root())?.value ?? {};
  const kept: Dict = {};
  for (const k of SIMPLE) {
    const v = await from.follow(root[k]);
    if (typeof v === "string" && plain(v)) kept[k] = v;
  }
  const view = await from.follow(root["/ViewerPreferences"]);
  if (isDict(view)) {
    const own = Object.entries(view).filter(([, v]) => v !== null && plain(v));
    if (own.length) kept["/ViewerPreferences"] = Object.fromEntries(own.slice(0, 50));
  }
  const intents = await from.follow(root["/OutputIntents"]);
  let archive = false;
  for (const x of Array.isArray(intents) ? intents.slice(0, 5) : []) {
    const intent = await from.follow(x);
    archive ||= isDict(intent) && intent["/S"] === "/GTS_PDFA1";
  }
  // Sans sa fiche, la marque seule ne vaut rien.
  archive &&= Boolean(root["/Metadata"]);
  return { kept, tagged: isDict(await from.follow(root["/StructTreeRoot"])), archive };
}

/** Remet les réglages dans `path`. Faux, et fichier intact, si qpdf n'y arrive pas. */
export async function writeSettings(dir: string, path: string, kept: Dict): Promise<boolean> {
  if (!Object.keys(kept).length) return true;
  const to = reader(dir, path);
  const root = await to.root();
  if (!root) return false;
  const update = `${path}.json`;
  const done = `${path}.regle`;
  const head = { jsonversion: 2, pdfversion: "1.6", maxobjectid: to.last() };
  await writeFile(
    update,
    JSON.stringify({ qpdf: [head, { [`obj:${root.ref}`]: { value: { ...root.value, ...kept } } }] }),
  );
  const r = await runEngine("qpdf", [path, `--update-from-json=${update}`, "--object-streams=generate", done], {
    cwd: dir,
  });
  if (r.code !== 0 && r.code !== 3) return false;
  await rename(done, path);
  return true;
}
