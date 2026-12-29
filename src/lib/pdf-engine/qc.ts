/**
 * ALTAÏR PDF : contrôle qualité automatique de CHAQUE fichier produit, avant de le proposer au téléchargement (v0.664).
 * Exigence non négociable du porteur : « je préfère un échec clairement expliqué à un document incorrect présenté comme
 * réussi ». Un contrôle en échec bloque le téléchargement ; un avertissement est montré à côté du fichier.
 *
 * PDF : fichier présent et non vide, format réel (%PDF), structure vérifiée par qpdf, ouverture (sans mot de passe ou avec
 * celui posé), nombre de pages attendu, rendu réel des pages par Poppler (pages illisibles), pages blanches involontaires,
 * texte conservé (part des mots retrouvés), montants conservés, caractères spéciaux (€, accents).
 * Image : format réel, décodage complet, dimensions attendues.
 */
import { pluriel } from "@/lib/format/pluriel";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { runEngine, qpdfArgFile } from "./exec";
import { fittingRuns, takePnm } from "./page-raster";
import { oneWordPerLine, splitPages } from "./parse";
import { missingAmounts, wordRetention } from "./retention";
import { checkStructure } from "./structure";
import { sniffFormat, type RealFormat } from "./sniff";

export type CheckStatus = "ok" | "attention" | "echec";
export interface QcCheck {
  label: string;
  status: CheckStatus;
  detail?: string;
}

export const qcVerdict = (checks: QcCheck[]): CheckStatus =>
  checks.some((c) => c.status === "echec")
    ? "echec"
    : checks.some((c) => c.status === "attention")
      ? "attention"
      : "ok";

/** Part de pixels « encrés » d'une image PGM (P5, 8 bits) : < 0,2 % = page blanche. Règle pure. */
export function inkRatio(pgm: Uint8Array): number | null {
  // En-tête : P5 <largeur> <hauteur> <max> puis un blanc, puis les pixels.
  let pos = 0;
  const tokens: string[] = [];
  while (tokens.length < 4 && pos < pgm.length) {
    while (pos < pgm.length && /\s/.test(String.fromCharCode(pgm[pos]!))) pos++;
    if (pgm[pos] === 0x23) {
      while (pos < pgm.length && pgm[pos] !== 0x0a) pos++;
      continue;
    }
    let t = "";
    while (pos < pgm.length && !/\s/.test(String.fromCharCode(pgm[pos]!))) t += String.fromCharCode(pgm[pos++]!);
    tokens.push(t);
  }
  if (tokens[0] !== "P5") return null;
  const w = Number(tokens[1]),
    h = Number(tokens[2]);
  const data = pgm.subarray(pos + 1, pos + 1 + w * h);
  if (!w || !h || data.length < w * h) return null;
  let ink = 0;
  for (let i = 0; i < data.length; i++) if (data[i]! < 235) ink++;
  return ink / data.length;
}

/** Regroupe des numéros de page croissants en plages continues : [1,2,3,7] → [[1,3],[7,7]]. Règle pure. */
export function pageRuns(pages: number[], max = 60): [number, number][] {
  const runs: [number, number][] = [];
  for (const p of [...pages].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && p === last[1] + 1 && p - last[0] < max) last[1] = p;
    else if (!last || p > last[1]) runs.push([p, p]);
  }
  return runs;
}

/**
 * Rend les pages `pages` (1..n) en niveaux de gris basse définition et mesure leur encre. null = page illisible.
 * Un seul lancement de Poppler par suite de pages (un par page prenait plus de temps que le traitement lui-même).
 */
export async function pageInk(dir: string, file: string, pages: number[]): Promise<(number | null)[]> {
  const ink = new Map<number, number | null>();
  const runs: [number, number][] = [];
  for (const run of pageRuns(pages)) runs.push(...(await fittingRuns(dir, file, [run], 24, 1, "CropBox")));
  for (const [from, to] of runs) {
    const prefix = `qc-${from}-${Math.random().toString(36).slice(2, 8)}`;
    await runEngine(
      "pdftoppm",
      ["-q", "-cropbox", "-r", "24", "-gray", "-f", String(from), "-l", String(to), file, join(dir, prefix)],
      { cwd: dir },
    ).catch(() => null);
    for (const path of await listFiles(dir, `${prefix}-`)) {
      const n = Number(/-(\d+)\.pgm$/.exec(path)?.[1]);
      const bytes = await takePnm(path);
      if (n && bytes) ink.set(n, inkRatio(bytes));
    }
  }
  return pages.map((p) => ink.get(p) ?? null);
}

/** Pages échantillonnées pour le rendu : toutes jusqu'à 40, sinon 40 réparties (première et dernière incluses). */
export function samplePages(total: number, max = 40): number[] {
  if (total <= max) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total]);
  for (let i = 0; set.size < max; i++) set.add(1 + Math.round((i * (total - 1)) / (max - 1)));
  return [...set].sort((a, b) => a - b);
}

export interface PdfExpectations {
  /** Nombre de pages attendu (null = inconnu, par exemple après une réparation). */
  pages?: number | null;
  /** Texte natif de la source, page par page (contrôle de conservation du texte). */
  sourceTextPages?: string[] | null;
  /** Correspondance page produite → page source (1..n) ; par défaut identité. */
  pageMap?: number[] | null;
  /** Lignes retirées exprès (« Modifier le texte ») : elles ne comptent pas comme perdues. */
  removedLines?: { p: number; text: string }[];
  /** Part minimale des mots retrouvés (défaut 0,98). */
  minRetention?: number;
  /** Mesure l'encre de pages de la source : une page encrée devenue blanche est une erreur. */
  sourceInk?: ((pages: number[]) => Promise<(number | null)[]>) | null;
  /** Mot de passe d'ouverture posé sur le fichier produit (contrôle d'ouverture). */
  openPassword?: string | null;
  /** Le fichier produit doit être chiffré (protection). */
  mustBeEncrypted?: boolean;
  /** Le fichier produit ne doit plus être chiffré (déverrouillage). */
  mustBeDecrypted?: boolean;
  /** Copie dont lire le texte à la place du fichier produit : la même, pages remises droites. */
  readBack?: string;
  /** Du texte a pu être posé par-dessus celui du document. */
  addedOver?: boolean;
  /** Le texte est volontairement retiré (caviardage, aplatissement) : pas de contrôle de conservation. */
  textMayChange?: boolean;
}

/** Constat de qpdf dit simplement : ses messages sont en anglais et citent des fichiers du serveur. Règle pure. */
export function structureDetail(state: "saine" | "avertissements" | "abimee", messages: string[]): string {
  if (state === "saine") return "Vérifiée par qpdf";
  if (messages.some((m) => /jpe?g|jpx|image/i.test(m)))
    return "Une image du document est incomplète ou abîmée : vérifiez son affichage.";
  return state === "abimee"
    ? "Le fichier est abîmé : essayez « Réparer » sur l'original."
    : "Le fichier s'ouvre, avec de petits défauts d'écriture : vérifiez son affichage.";
}

/** Le fichier est-il protégé, ou ouvert, comme demandé ? */
async function protectionChecks(dir: string, file: string, expect: PdfExpectations, pw: string[]): Promise<QcCheck[]> {
  const checks: QcCheck[] = [];
  const req =
    expect.mustBeEncrypted || expect.mustBeDecrypted
      ? await runEngine("qpdf", ["--requires-password", file], { cwd: dir })
      : null;
  if (expect.mustBeEncrypted) {
    const enc = await runEngine("qpdf", ["--show-encryption", ...pw, file], { cwd: dir });
    const encrypted = !/not encrypted/i.test(enc.stdout.toString("utf8"));
    checks.push({
      label: "Protection posée",
      status: encrypted ? "ok" : "echec",
      detail: encrypted ? undefined : "Le fichier n'est pas chiffré.",
    });
    if (expect.openPassword)
      checks.push({
        label: "Mot de passe demandé à l'ouverture",
        status: req?.code === 0 ? "ok" : "echec",
        detail: req?.code === 0 ? undefined : "Le fichier s'ouvre sans mot de passe.",
      });
  }
  if (expect.mustBeDecrypted) {
    checks.push({
      label: "Ouverture sans mot de passe",
      status: req?.code === 2 ? "ok" : "echec",
      detail: req?.code === 2 ? undefined : "Le fichier est encore chiffré.",
    });
  }
  return checks;
}

/** Les pages s'affichent-elles, sans page devenue blanche ? */
async function displayChecks(
  dir: string,
  readable: string,
  pages: number,
  expect: PdfExpectations,
): Promise<QcCheck[]> {
  const checks: QcCheck[] = [];
  // Rendu réel des pages (échantillon) : illisibles et pages blanches involontaires.
  const sample = samplePages(pages);
  const ink = await pageInk(dir, readable, sample);
  const unreadable = sample.filter((_, i) => ink[i] === null);
  checks.push({
    label: "Affichage des pages",
    status: unreadable.length ? "echec" : "ok",
    detail: unreadable.length
      ? `Page${unreadable.length > 1 ? "s" : ""} illisible${unreadable.length > 1 ? "s" : ""} : ${unreadable.slice(0, 10).join(", ")}`
      : `${sample.length} page${sample.length > 1 ? "s" : ""} affichée${sample.length > 1 ? "s" : ""} et vérifiée${sample.length > 1 ? "s" : ""}`,
  });
  if (expect.sourceInk) {
    const map = expect.pageMap ?? Array.from({ length: pages }, (_, i) => i + 1);
    // Seules les pages sorties blanches sont comparées à leur source : le plus souvent aucune.
    const white = sample.filter((p, i) => map[p - 1] && ink[i] != null && ink[i]! < 0.0005);
    const before = white.length ? await expect.sourceInk(white.map((p) => map[p - 1]!)) : [];
    const blanks = white.filter((_, i) => before[i] != null && before[i]! > 0.002);
    checks.push({
      label: "Pages blanches involontaires",
      status: blanks.length ? "echec" : "ok",
      detail: blanks.length
        ? `Page${blanks.length > 1 ? "s" : ""} devenue${blanks.length > 1 ? "s" : ""} blanche${blanks.length > 1 ? "s" : ""} : ${blanks.join(", ")}`
        : "Aucune",
    });
  }
  return checks;
}

/** Mots, montants et signes retrouvés dans le fichier produit. */
async function textChecks(
  dir: string,
  readable: string,
  pages: number,
  expect: PdfExpectations,
  sourceTextPages: string[],
): Promise<QcCheck[]> {
  const checks: QcCheck[] = [];
  const srcAll = [...sourceTextPages];
  for (const l of expect.removedLines ?? []) srcAll[l.p - 1] = withoutLine(srcAll[l.p - 1] ?? "", l.text);
  const map = expect.pageMap ?? Array.from({ length: pages }, (_, i) => i + 1);
  const before = map.map((p) => srcAll[p - 1] ?? "").join("\n");
  if (before.replace(/\s+/g, "").length < 20) return [];
  const t = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", expect.readBack ?? readable, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  let after = splitPages(t.stdout.toString("utf8"), pages).join("\n");
  let ret = await wordRetention(before, after);
  const min = expect.minRetention ?? 0.98;
  let lost = await missingAmounts(before, after);
  // Un ajout posé sur du texte se lit mêlé à lui : on relit alors dans l'ordre d'écriture, où l'ajout vient après.
  if (expect.addedOver && (ret < min || lost.length)) {
    const args = ["-q", "-raw", "-enc", "UTF-8", readable, "-"];
    const raw = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 128 * 1024 * 1024 });
    const again = splitPages(raw.stdout.toString("utf8"), pages).join("\n");
    const rawRet = await wordRetention(before, again);
    if (rawRet > ret) [ret, after] = [rawRet, again];
    if (lost.length) {
      // Mot par mot : une référence voisine (« 313000001 179.48 ») ne passe pas pour le début du montant.
      const still = new Set(await missingAmounts(oneWordPerLine(before), oneWordPerLine(again)));
      // « 1 234,50 » n'y garde que son dernier groupe.
      lost = lost.filter((m) => still.has(m) || still.has(m.slice(-6)));
    }
  }
  checks.push({
    label: "Texte conservé",
    status: ret >= min ? "ok" : ret >= min - 0.1 ? "attention" : "echec",
    detail: `${(Math.floor(ret * 1000) / 10).toString().replace(".", ",")} % des mots retrouvés`,
  });
  checks.push({
    label: "Montants conservés",
    status: lost.length ? "echec" : "ok",
    detail: lost.length ? `Absents : ${lost.slice(0, 6).join(" · ")}` : undefined,
  });
  const specials = (s: string) => (s.match(/[€éèêàçùôîœ«»°]/gi) ?? []).length;
  const sb = specials(before),
    sa = specials(after);
  if (sb > 0)
    checks.push({
      label: "Caractères spéciaux (€, accents)",
      status: sa >= sb * 0.98 ? "ok" : "attention",
      detail:
        sa >= sb * 0.98
          ? undefined
          : `${pluriel(sb - sa, "caractère spécial non retrouvé", "caractères spéciaux non retrouvés")}`,
    });
  return checks;
}

export async function checkPdf(dir: string, file: string, expect: PdfExpectations = {}): Promise<QcCheck[]> {
  const checks: QcCheck[] = [];
  let size = 0;
  try {
    size = (await stat(file)).size;
  } catch {
    return [{ label: "Fichier produit", status: "echec", detail: "Le fichier n'a pas été créé." }];
  }
  if (!size) return [{ label: "Fichier produit", status: "echec", detail: "Le fichier est vide." }];
  const head = new Uint8Array(await readFile(file)).subarray(0, 1024);
  if (sniffFormat(head) !== "pdf")
    return [{ label: "Format réel", status: "echec", detail: "Le fichier produit n'est pas un PDF." }];
  checks.push({ label: "Format réel", status: "ok", detail: "PDF" });

  const pw = expect.openPassword ? [await qpdfArgFile(dir, [`--password=${expect.openPassword}`])] : [];
  checks.push(...(await protectionChecks(dir, file, expect, pw)));

  const st = await checkStructure(dir, file, pw);
  checks.push({
    label: "Structure du PDF",
    status: st.state === "saine" ? "ok" : st.state === "avertissements" ? "attention" : "echec",
    detail: structureDetail(st.state, st.messages),
  });

  const np = await runEngine("qpdf", [...pw, "--show-npages", file], { cwd: dir });
  const pages = Number(np.stdout.toString("utf8").trim());
  if (!Number.isFinite(pages) || pages < 1) {
    checks.push({ label: "Pages", status: "echec", detail: "Aucune page lisible." });
    return checks;
  }
  if (expect.pages != null)
    checks.push({
      label: "Pages",
      status: pages === expect.pages ? "ok" : "echec",
      detail: pages === expect.pages ? `${pages}` : `${pages} au lieu de ${expect.pages}`,
    });
  else checks.push({ label: "Pages", status: "ok", detail: `${pages}` });

  // Copie déchiffrée temporaire (mot de passe par fichier d'arguments, jamais en ligne de commande) pour le rendu et le texte.
  let readable = file;
  if (pw.length) {
    readable = join(dir, `qc-clair-${Date.now()}.pdf`);
    await runEngine("qpdf", [...pw, "--decrypt", file, readable], { cwd: dir });
  }
  checks.push(...(await displayChecks(dir, readable, pages, expect)));
  if (expect.sourceTextPages && !expect.textMayChange)
    checks.push(...(await textChecks(dir, readable, pages, expect, expect.sourceTextPages)));
  return checks;
}

export async function checkImage(
  file: string,
  expect: { format: RealFormat; width?: number; height?: number },
): Promise<QcCheck[]> {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch {
    return [{ label: "Fichier produit", status: "echec", detail: "L'image n'a pas été créée." }];
  }
  if (!bytes.length) return [{ label: "Fichier produit", status: "echec", detail: "L'image est vide." }];
  const real = sniffFormat(new Uint8Array(bytes));
  const checks: QcCheck[] = [
    {
      label: "Format réel",
      status: real === expect.format ? "ok" : "echec",
      detail: real === expect.format ? expect.format.toUpperCase() : `${real} au lieu de ${expect.format}`,
    },
  ];
  if (expect.format === "tiff") return checks; // décodé par Poppler lui-même, pas par le décodeur d'images.
  try {
    // En-tête lu avant décodage (audit cyber CX-05) : une image géante est « illisible » sans être ouverte.
    const { loadImageSafe } = await import("@/lib/images/safe-image");
    const img = await loadImageSafe(new Uint8Array(bytes));
    const okDims = (!expect.width || img.width === expect.width) && (!expect.height || img.height === expect.height);
    checks.push({
      label: "Image lisible",
      status: img.width > 0 && img.height > 0 ? "ok" : "echec",
      detail: `${img.width} × ${img.height} px`,
    });
    if (expect.width || expect.height)
      checks.push({
        label: "Dimensions",
        status: okDims ? "ok" : "echec",
        detail: okDims
          ? undefined
          : `${img.width} × ${img.height} au lieu de ${expect.width ?? "?"} × ${expect.height ?? "?"}`,
      });
  } catch {
    checks.push({ label: "Image lisible", status: "echec", detail: "L'image ne se décode pas." });
  }
  return checks;
}

/** Fichiers d'un dossier, triés par nom (sorties de pdftoppm, pdfimages, --split-pages). */
export async function listFiles(dir: string, prefix: string): Promise<string[]> {
  return (await readdir(dir))
    .filter((n) => n.startsWith(prefix))
    .sort((a, b) => a.localeCompare(b, "fr", { numeric: true }))
    .map((n) => join(dir, n));
}

/** Texte d'une page sans une de ses lignes (une seule occurrence, quels que soient les espaces). Règle pure. */
export function withoutLine(page: string, line: string): string {
  const words = line.split(/\s+/).filter(Boolean);
  const cut = (parts: string[]) => {
    const re = new RegExp(`(^|\\s)${parts.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}(?=\\s|$)`);
    const found = re.test(page);
    page = page.replace(re, "$1");
    return found;
  };
  // Poppler peut ranger les mots d'une ligne à d'autres endroits (colonnes) : on les retire alors un à un.
  if (words.length && !cut(words)) for (const w of words) cut([w]);
  return page;
}
