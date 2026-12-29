/** ALTAÏR PDF : numéros de page, filigrane et recadrage. */
import { pluriel } from "@/lib/format/pluriel";
import { StandardFonts, rgb, degrees } from "pdf-lib";
import { logged } from "@/lib/fallback";
import { isArchive } from "./archive";
import { runEngine, PdfEngineError } from "./exec";
import { pageView } from "./geometry";
import { plainFonts } from "./plain-font";
import { type Opts, type ToolRun, withPdfLib, pdfOut, stem } from "./helpers";
import { renderPages, hasInk, shadeOf } from "./page-raster";
import { pageList } from "./parse";
import { type InputFile, preparePdf, requirePdfPermission } from "./prepare";
import { pageRuns, type QcCheck } from "./qc";
import { optNum, pagesOrThrow } from "./tools-shared";

/** Agrandissement d'une écriture posée sur un plan (A2, A0…), où la taille d'une page A4 serait illisible. */
const planScale = (v: { w: number; h: number }, from: number) => Math.max(1, Math.min(v.w, v.h) / from);

/** Gris du fond sous lequel une écriture foncée se lit moins bien qu'une claire : le numéro, puis le filigrane. */
const [DARK_SPOT, DARK_PAGE] = [140, 110];
/** Pages regardées avant un filigrane, et leur résolution : une photo pleine page est longue à ouvrir. */
const [SHADE_PAGES, SHADE_DPI] = [200, 18];

/** Pages au fond sombre (menu, plaquette) : un filigrane foncé ne s'y verrait pas. */
export async function darkPages(dir: string, pdf: string, pages: number[]): Promise<Set<number>> {
  const dark = new Set<number>();
  // Long document : des pages régulièrement espacées, chacune donnant son ton à celles qui la suivent.
  const step = Math.ceil(pages.length / SHADE_PAGES);
  const seen = pages.filter((_, i) => i % step === 0);
  for (let from = 0; from < seen.length; from += 20) {
    const shown = await renderPages(dir, pdf, pageRuns(seen.slice(from, from + 20)), SHADE_DPI, true).catch(
      logged("altair-pdf.filigrane.fond", null),
    );
    for (const [n, page] of shown ?? [])
      if (shadeOf(page, 1, { x0: 0, y0: 0, x1: page.width, y1: page.height }) < DARK_PAGE) dark.add(n);
  }
  return new Set(pages.filter((_, i) => dark.has(pages[i - (i % step)]!)));
}

export async function numeroter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const pos = o.position ?? "bas-centre";
  const fmt = o.format ?? "n/t";
  const first = optNum(o, "premier", 1, 1, 9999, "Premier numéro");
  // Couverture ou annexe laissée sans numéro : le compte ne porte que sur les pages choisies.
  const chosen = [...new Set(pagesOrThrow(o.pages, p.info.pages))].sort((a, b) => a - b);
  const last = first + chosen.length - 1;
  const covered: number[] = [];
  const dark = new Set<number>();
  const out = await withPdfLib(dir, p, async (doc) => {
    const own = isArchive(doc) ? (await plainFonts(doc)("Page 0123456789 sur /"))?.font : null;
    const font = own ?? (await doc.embedFont(StandardFonts.Helvetica));
    const spots = chosen.map((n, i) => {
      const label =
        fmt === "n" ? `${first + i}` : fmt === "page" ? `Page ${first + i} sur ${last}` : `${first + i} / ${last}`;
      const v = pageView(doc.getPage(n - 1));
      const k = planScale(v.shown, 842);
      // Étiquette ou bandeau : le numéro rapetisse et se rapproche du bord, au lieu de tomber hors de la page.
      const size = Math.min(9 * k, v.shown.h / 2, (v.shown.w * 0.9) / font.widthOfTextAtSize(label, 1));
      const w = font.widthOfTextAtSize(label, size);
      const side = Math.min(28 * k, (v.shown.w - w) / 2);
      const x = pos === "bas-centre" ? (v.shown.w - w) / 2 : pos === "bas-gauche" ? side : v.shown.w - w - side;
      const low = Math.min(18 * k, (v.shown.h - size) / 2);
      return { n, label, v, x, w, size, y: pos === "haut-droite" ? Math.max(low, v.shown.h - 24 * k) : low };
    });
    // Place déjà prise par un pied de page : dit à l'utilisateur, qui choisit un autre endroit.
    for (let from = 0; from < spots.length; from += 20) {
      const part = spots.slice(from, from + 20);
      const seen = await renderPages(dir, p.viewPath, pageRuns(part.map((s) => s.n)), 48, true);
      for (const { n, v, x, y, w, size } of part) {
        const page = seen.get(n);
        const top = v.shown.h - y - size;
        const spot = { x0: x, y0: top, x1: x + w, y1: top + size * 1.2 };
        if (page && hasInk(page, 48 / 72, spot)) covered.push(n);
        if (page && shadeOf(page, 48 / 72, spot) < DARK_SPOT) dark.add(n);
      }
    }
    for (const { n, label, v, x, y, size } of spots) {
      const at = v.at(x, y);
      doc.getPage(n - 1).drawText(label, {
        x: at.x,
        y: at.y,
        size,
        font,
        color: dark.has(n) ? rgb(0.96, 0.96, 0.98) : rgb(0.25, 0.25, 0.3),
        rotate: degrees(v.rot),
      });
    }
  });
  const output = await pdfOut(dir, out, `${stem(p.name)}-numerote.pdf`, p, { pages: p.info.pages });
  output.checks.push(...(await unseenOn(dir, p.path, out, chosen, "Numéros")));
  return {
    outputs: [output],
    notes: [
      chosen.length === p.info.pages
        ? "Numéros ajoutés par-dessus le contenu, sans rien déplacer."
        : `${pluriel(chosen.length, "page numérotée", "pages numérotées")} sur ${p.info.pages}, sans rien déplacer.`,
      ...(covered.length
        ? [
            `Le numéro touche un texte ou un dessin déjà présent ${covered.length > 1 ? `sur ${covered.length} pages (à partir de la page ${covered[0]})` : `à la page ${covered[0]}`} : choisissez une autre position.`,
          ]
        : []),
    ],
    engines: ["pdf-lib", "Poppler"],
  };
}
/** Page abîmée où rien de ce qui a été ajouté ne s'affiche : dite, car le document sort quand même. */
async function unseenOn(
  dir: string,
  before: string,
  after: string,
  chosen: number[],
  label: string,
): Promise<QcCheck[]> {
  const lettersOf = async (file: string) => {
    const r = await runEngine("pdftotext", ["-q", "-raw", "-enc", "UTF-8", file, "-"], {
      cwd: dir,
      maxOutputBytes: 128 * 1024 * 1024,
      timeoutMs: 120_000,
    });
    return r.code === 0
      ? r.stdout
          .toString("utf8")
          .split("\f")
          .map((t) => t.replace(/\s/g, "").length)
      : null;
  };
  const [old, now] = [await lettersOf(before), await lettersOf(after)];
  const unseen = old && now ? chosen.filter((n) => (now[n - 1] ?? 0) <= (old[n - 1] ?? 0)) : [];
  if (!unseen.length) return [];
  return [
    {
      label,
      status: "attention",
      detail: `Peut ne pas se voir : ${pageList(unseen)}, écrite de façon abîmée. Passez le document dans « Réparer », puis recommencez.`,
    },
  ];
}

export async function filigrane(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const text = (o.texte ?? "COPIE").trim().slice(0, 60) || "COPIE";
  const opacity = optNum(o, "opacite", 15, 5, 60, "Opacité") / 100;
  const chosen = [...new Set(pagesOrThrow(o.pages, p.info.pages))];
  const dark = await darkPages(dir, p.viewPath, chosen);
  const out = await withPdfLib(dir, p, async (doc) => {
    const line = await plainFonts(doc, true)(text);
    if (!line)
      throw new PdfEngineError("Ce texte contient des caractères que la police du filigrane ne sait pas écrire.");
    for (const n of chosen) {
      const page = doc.getPage(n - 1);
      const v = pageView(page);
      const { w: width, h: height } = v.shown;
      const size = Math.min(
        96 * planScale(v.shown, 595),
        (Math.hypot(width, height) * 0.7) / Math.max(4, text.length * 0.6),
        // Un signe chinois est deux fois plus large qu'une lettre.
        (Math.hypot(width, height) * 0.8) / line.width(1),
      );
      const w = line.width(size);
      const ang = Math.atan2(height, width);
      const at = v.at(
        width / 2 - (w / 2) * Math.cos(ang) + (size / 3) * Math.sin(ang),
        height / 2 - (w / 2) * Math.sin(ang) - (size / 3) * Math.cos(ang),
      );
      line.draw(page, {
        x: at.x,
        y: at.y,
        size,
        color: dark.has(n) ? rgb(1, 0.86, 0.86) : rgb(0.55, 0.1, 0.12),
        opacity,
        angle: (ang * 180) / Math.PI + v.rot,
      });
    }
  });
  const output = await pdfOut(dir, out, `${stem(p.name)}-filigrane.pdf`, p, {
    pages: p.info.pages,
    minRetention: 0.95,
  });
  output.checks.push(...(await unseenOn(dir, p.path, out, chosen, "Filigrane")));
  return {
    outputs: [output],
    notes: [
      `« ${text} » à ${Math.round(opacity * 100)} % d'opacité sur ${chosen.length === p.info.pages ? "chaque page" : pluriel(chosen.length, "page")}.`,
    ],
    engines: ["pdf-lib"],
  };
}

export async function recadrer(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const mm = optNum(o, "marge", 10, 1, 80, "Marge à rogner", false);
  const pts = (mm * 72) / 25.4;
  const pages = new Set(pagesOrThrow(o.pages, p.info.pages));
  const out = await withPdfLib(dir, p, (doc) => {
    doc.getPages().forEach((page, i) => {
      if (!pages.has(i + 1)) return;
      const { box } = pageView(page);
      if (box.width <= pts * 2 + 36 || box.height <= pts * 2 + 36)
        throw new PdfEngineError(`Page ${i + 1} trop petite pour rogner ${mm} mm de chaque côté.`);
      page.setCropBox(box.x + pts, box.y + pts, box.width - 2 * pts, box.height - 2 * pts);
    });
  });
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-recadre.pdf`, p, { pages: p.info.pages, minRetention: 0.6 })],
    notes: [
      `${String(mm).replace(".", ",")} mm rognés de chaque côté sur ${pluriel(pages.size, "page")}. Le contenu hors cadre reste dans le fichier (masqué) : pour l'effacer vraiment, passez par « PDF en images » puis « Images en PDF ».`,
    ],
    engines: ["pdf-lib"],
  };
}
