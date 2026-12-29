/** ALTAÏR PDF : comparaison de deux documents. */
import { deNom } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reportStep, runEngine } from "./exec";
import { type ToolRun, assertLang, pageImage, ocrImageFile, uprightForOcr, eraseImages } from "./helpers";
import { OCR_MAX_PAGES_PER_JOB, RENDER_MAX_PAGES } from "./limits";
import {
  renderPage,
  SCAN_COMPARE_DPI,
  pageChange,
  type PageChange,
  renderPages,
  COMPARE_DPI,
  PICTURE_COMPARE_DPI,
} from "./page-raster";
import { imageShares, pageList, SCAN_SHARE } from "./parse";
import { textsAside } from "./aside";
import { type InputFile, preparePdf, requirePdfPermission, type PreparedPdf } from "./prepare";
import { pageRuns } from "./qc";
import { pairPages, splitMoved, lineDiff } from "./diff";

// ───────────────────────────── Comparer ─────────────────────────────

/** Texte de chaque page. Un filigrane ajouté est une ligne de plus, pas dix morceaux de mot au milieu du tableau. */
const writtenTexts = async (dir: string, p: PreparedPdf) => [...(await textsAside(dir, p.viewPath, p.seenText)).texts];

/** Pages dont une bonne part est une image : ce qui y est écrit ne se lit pas dans le texte du PDF. */
async function picturePages(dir: string, p: PreparedPdf): Promise<Set<number>> {
  const quiet = { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 };
  const list = await runEngine("pdfimages", ["-list", p.viewPath], quiet);
  const sizes = await runEngine("pdfinfo", ["-f", "1", "-l", String(p.info.pages), p.viewPath], quiet);
  const shares = imageShares(list.stdout.toString("utf8"), sizes.stdout.toString("utf8"), p.info.pages);
  return new Set(shares.flatMap((v, i) => (v >= SCAN_SHARE ? [i + 1] : [])));
}

/**
 * Scan qui porte aussi du texte (pied de page, tampon, lecture OCR d'un autre logiciel) : un chiffre changé dans l'image ne
 * se voit ni dans ce texte, ni sur une petite image de la page. Elle est regardée de plus près.
 */
function closerLook(dir: string, a: PreparedPdf, b: PreparedPdf) {
  let pictures: Promise<Set<number>[]> | null = null;
  return async (x: { a: number; b: number }): Promise<PageChange | null> => {
    pictures ??= Promise.all([picturePages(dir, a), picturePages(dir, b)]);
    const [pa, pb] = await pictures;
    if (!pa!.has(x.a) && !pb!.has(x.b)) return null;
    const one = await renderPage(dir, a.viewPath, x.a, PICTURE_COMPARE_DPI, true);
    const two = one && (await renderPage(dir, b.viewPath, x.b, PICTURE_COMPARE_DPI, true));
    return one && two ? pageChange(one, two) : null;
  };
}

/** Aspect de chaque page mise face à face : changé ou non, et où. */
async function looksOf(dir: string, a: PreparedPdf, b: PreparedPdf, seen: { a: number; b: number }[]) {
  const visual: { page: number; changed: boolean; where: string }[] = [];
  const closer = closerLook(dir, a, b);
  const BATCH = 20;
  for (let at = 0; at < seen.length; at += BATCH) {
    const part = seen.slice(at, at + BATCH);
    reportStep(`Comparaison des pages ${at + 1} à ${at + part.length} sur ${seen.length}`);
    const both = async (list: typeof part, dpi: number) =>
      [
        await renderPages(dir, a.viewPath, pageRuns(list.map((x) => x.a)), dpi),
        await renderPages(dir, b.viewPath, pageRuns(list.map((x) => x.b)), dpi),
      ] as const;
    const [ia, ib] = await both(part, COMPARE_DPI);
    for (const x of part) {
      let [pa, pb] = [ia.get(x.a), ib.get(x.b)];
      // Page immense : comparée plus petite plutôt que pas du tout.
      if (!pa || !pb) {
        const [sa, sb] = await both([x], COMPARE_DPI / 2);
        [pa, pb] = [sa.get(x.a), sb.get(x.b)];
      }
      let look = (await pageChange(pa, pb)) ?? { changed: true, where: "" };
      // Au point près, rien n'a bougé : inutile d'y regarder de plus près.
      if (!look.changed && pa && pb && Buffer.compare(pa.data, pb.data)) look = (await closer(x)) ?? look;
      visual.push({ page: x.b, ...look });
    }
  }
  return visual;
}

export async function comparer(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const a = await preparePdf(dir, 0, inputs[0]!);
  const b = await preparePdf(dir, 1, inputs[1]!);
  requirePdfPermission(a, "copy");
  requirePdfPermission(b, "copy");
  // Pages scannées : leur texte est lu, sinon un prix changé d'un scan à l'autre ne se verrait pas.
  const bare = [a, b].map((p) =>
    p.seenText.flatMap((t, i) => (t.trim() && !p.info.garbledPages.includes(i + 1) ? [] : [i + 1])),
  );
  const count = bare.flat().length;
  const tooMany = count > OCR_MAX_PAGES_PER_JOB;
  if (count && !tooMany) await assertLang(dir, "fra+eng");
  const texts = [await writtenTexts(dir, a), await writtenTexts(dir, b)];
  // Page restée la même d'une version à l'autre : lue une seule fois, et jamais de deux façons.
  const known = new Map<string, string>();
  // Même scan réenregistré : ses points ont un peu bougé, ses chiffres non. Relu, il montrerait des différences de lecture.
  const resaved = async (n: number) => {
    if (!bare[0]!.includes(n)) return false;
    const [pa, pb] = [
      await renderPage(dir, a.viewPath, n, SCAN_COMPARE_DPI, true),
      await renderPage(dir, b.viewPath, n, SCAN_COMPARE_DPI, true),
    ];
    const seen = pa && pb ? await pageChange(pa, pb) : null;
    return seen !== null && !seen.changed;
  };
  const readScan = async (p: PreparedPdf, n: number) => {
    reportStep(`Lecture de la page scannée ${n} ${deNom(p.name)}`);
    const image = await pageImage(dir, p, n);
    const same = createHash("sha256")
      .update(await readFile(image))
      .digest("hex");
    let text = known.get(same);
    if (text === undefined) {
      text = (await ocrImageFile(dir, (await uprightForOcr(dir, image)).path, "fra+eng", n)).text;
      known.set(same, text);
    }
    await eraseImages(dir, `ocr-${n}`);
    return text;
  };
  for (const [i, p] of [a, b].entries())
    for (const n of tooMany ? [] : bare[i]!)
      texts[i]![n - 1] = i && (await resaved(n)) ? texts[0]![n - 1]! : await readScan(p, n);
  // Scan annoté dans une seule version : son peu de texte ne dit rien de la page. Elle est lue comme l'autre, sinon tout le
  // scan passerait pour retiré ou ajouté.
  const amount = (t: string) => t.replace(/\s/g, "").length;
  let left = OCR_MAX_PAGES_PER_JOB - count;
  for (const [i, p] of [b, a].entries())
    for (const n of tooMany ? [] : bare[i]!) {
      const other = texts[1 - i]!;
      const written = amount(other[n - 1] ?? "");
      if (bare[1 - i]!.includes(n) || n > other.length || amount(texts[i]![n - 1]!) < 2 * written || left-- <= 0)
        continue;
      const text = await readScan(p, n);
      if (amount(text) <= 1.5 * written) continue;
      // Ligne écrite que la lecture n'a pas vue : elle est exacte, elle reste.
      const read = new Set(text.split(/\s+/));
      const missed = other[n - 1]!.split("\n").filter((l) =>
        l
          .trim()
          .split(/\s+/)
          .some((w) => w && !read.has(w)),
      );
      other[n - 1] = [text.trimEnd(), ...missed].join("\n");
    }
  const [ta, tb] = [texts[0]!, texts[1]!];
  const scans = !tooMany && texts.some((t, i) => bare[i]!.some((n) => t[n - 1]!.trim()));
  const pairs = await pairPages(ta, tb);
  const { changed, moved } = splitMoved(
    (await lineDiff(ta, tb, pairs)).filter((d) => d.op !== "same"),
    pairs,
  );
  // Différence visuelle, pages mises face à face.
  const facing = pairs.flatMap((x) => (x.a !== null && x.b !== null ? [{ a: x.a, b: x.b }] : []));
  const seen = facing.slice(0, RENDER_MAX_PAGES);
  const added = pairs.flatMap((x) => (x.a === null ? [x.b!] : []));
  const removed = pairs.flatMap((x) => (x.b === null ? [x.a!] : []));
  const visual = await looksOf(dir, a, b, seen);
  const money = changed.filter((d) => /\d[.,]\d{2}/.test(d.text));
  // Image, trait ou couleur changés sans toucher au texte : le rapport doit le dire aussi.
  const looks = visual.filter((v) => v.changed);
  const places = looks.map((v) => `page ${v.page}${v.where ? ` (${v.where})` : ""}`);
  const report = [
    `Comparaison : ${a.name} → ${b.name}`,
    `Pages : ${a.info.pages} → ${b.info.pages}`,
    ...(added.length ? [`Pages ajoutées : ${added.join(", ")}`] : []),
    ...(removed.length ? [`Pages retirées : ${removed.join(", ")}`] : []),
    `Lignes ajoutées : ${changed.filter((d) => d.op === "add").length}, retirées : ${changed.filter((d) => d.op === "del").length}`,
    ...(looks.length ? [`Aspect modifié dans la seconde version : ${places.join(", ")}`] : []),
    ...(moved.length ? [`Lignes déplacées dans la page, texte inchangé : ${moved.length}`] : []),
    ...(!looks.length && !changed.length && !moved.length && !added.length && !removed.length
      ? ["Aucune différence trouvée"]
      : []),
    "",
    ...changed.map((d) => `${d.op === "add" ? "+" : "−"} p.${d.page} ${d.text}`),
    ...(moved.length ? ["", "Lignes déplacées :", ...moved.map((d) => `↕ p.${d.page} ${d.text}`)] : []),
  ].join("\n");
  const out = join(dir, "differences.txt");
  await writeFile(out, report);
  return {
    outputs: [
      {
        name: "rapport-differences.txt",
        path: out,
        mime: "text/plain; charset=utf-8",
        checks: [{ label: "Rapport", status: "ok", detail: `${pluriel(changed.length, "ligne modifiée")}` }],
      },
    ],
    notes: [
      a.info.pages !== b.info.pages ? `Nombre de pages différent : ${a.info.pages} → ${b.info.pages}.` : "",
      added.length ? `Ajoutées : ${pageList(added)}.` : "",
      removed.length ? `Retirées de la première version : ${pageList(removed)}.` : "",
      seen.length < facing.length
        ? `L'aspect est comparé sur les ${RENDER_MAX_PAGES} premières pages seulement ; le texte, sur toutes.`
        : "",
      tooMany
        ? `Trop de pages scannées pour lire leur texte (${count}, ${OCR_MAX_PAGES_PER_JOB} au plus) : seule la comparaison visuelle vaut pour elles.`
        : "",
      scans
        ? "Des pages scannées ont été lues par OCR : une différence peut venir de la lecture, vérifiez-la à l'œil."
        : "",
    ].filter(Boolean),
    data: {
      kind: "comparaison",
      diff: changed.slice(0, 2000),
      moved: moved.length,
      money: money.slice(0, 300),
      visual,
      pages: [a.info.pages, b.info.pages],
    },
    engines: scans ? ["Poppler", "Tesseract"] : ["Poppler"],
  };
}
