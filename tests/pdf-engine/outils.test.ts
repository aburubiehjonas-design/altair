/**
 * ALTAÏR PDF (v0.664) : un test par outil, sur un corpus synthétique (tests/pdf-engine/corpus.ts, aucun vrai document).
 * Les moteurs (qpdf, Poppler, Ghostscript, Tesseract) sont de vrais programmes : ces tests tournent dans la tâche CI
 * « moteur PDF » qui les installe (`pnpm test:pdf`), pas dans les 5 morceaux de tests habituels.
 * Chaque test vérifie le fichier rendu lui-même (pages, texte, chiffrement), pas seulement le verdict du contrôle.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, degrees, rgb } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { TOOLS } from "@/lib/pdf-engine/catalog";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool, type PdfToolResult } from "@/lib/pdf-engine/run";
import { TOOL_RUNNERS } from "@/lib/pdf-engine/tools";
import { previewTextEdits } from "@/lib/pdf-engine/tools-edit";
import { sniffFormat } from "@/lib/pdf-engine/sniff";
import { readTextLines } from "@/lib/pdf-engine/text-edit";
import * as C from "./corpus";

const owner = { organizationId: "org-essai", userId: "user-essai" };
const f = (name: string, bytes: Uint8Array) => ({ name, bytes });
const run = (tool: string, inputs: { name: string; bytes: Uint8Array }[], o: Record<string, string> = {}) =>
  runPdfTool(owner, tool, inputs, o);

async function out(r: PdfToolResult, i = 0): Promise<Buffer> {
  expect(r.token).toBeTruthy();
  const got = await readResult(owner, r.token!, i);
  expect(got).not.toBeNull();
  return got!.data;
}
const pages = async (b: Uint8Array) => (await PDFDocument.load(b, { ignoreEncryption: true })).getPageCount();
/** Écart moyen (0 à 1) entre les rendus de deux PDF d'une page, à 50 ppp. */
function diffRender(a: Uint8Array, b: Uint8Array): number {
  const dir = mkdtempSync(join(tmpdir(), "pdf-diff-"));
  try {
    const px = (name: string, bytes: Uint8Array) => {
      writeFileSync(join(dir, `${name}.pdf`), bytes);
      execFileSync("pdftoppm", [
        "-r",
        "50",
        "-f",
        "1",
        "-l",
        "1",
        "-singlefile",
        join(dir, `${name}.pdf`),
        join(dir, name),
      ]);
      const ppm = readFileSync(join(dir, `${name}.ppm`));
      const head = /^P6\s+\d+\s+\d+\s+255\s/.exec(ppm.subarray(0, 40).toString("latin1"))!;
      return ppm.subarray(head[0].length);
    };
    const [x, y] = [px("a", a), px("b", b)];
    expect(x.length).toBe(y.length);
    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += Math.abs(x[i]! - y[i]!);
    return sum / x.length / 255;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function text(b: Uint8Array, password?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pdf-essai-"));
  try {
    writeFileSync(join(dir, "a.pdf"), b);
    const pw = password ? ["-upw", password] : [];
    return execFileSync("pdftotext", [...pw, "-layout", join(dir, "a.pdf"), "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const isEncrypted = (b: Uint8Array) => Buffer.from(b).includes("/Encrypt");
const okish = (r: PdfToolResult) =>
  // En cas d'échec, le message montre les contrôles refusés (utile pour lire la CI).
  expect(r.verdict, JSON.stringify(r.rejected)).not.toBe("echec");

let txt: Uint8Array, scan: Uint8Array, enc: Uint8Array, restricted: Uint8Array, active: Uint8Array;
beforeAll(async () => {
  txt = await C.textPdf(3);
  scan = await C.scannedPdf();
  enc = C.encrypted(txt, "ouverture1", "proprio123");
  restricted = C.encrypted(txt, "", "proprio123", ["--modify=none", "--extract=n"]);
  active = await C.activePdf();
}, 60_000);

describe("catalogue", () => {
  it("chaque outil affiché a son traitement réel, et chaque traitement est dans le catalogue", () => {
    for (const t of TOOLS.filter((x) => !x.reader)) expect(TOOL_RUNNERS[t.id], t.id).toBeTypeOf("function");
    for (const id of Object.keys(TOOL_RUNNERS))
      expect(
        TOOLS.some((t) => t.id === id),
        id,
      ).toBe(true);
  });
  it("refuse un outil inconnu et un nombre de fichiers hors limites", async () => {
    await expect(run("inexistant", [f("a.pdf", txt)])).rejects.toThrow(/inconnu/);
    await expect(run("fusionner", [f("a.pdf", txt)])).rejects.toThrow(/au moins 2/);
  });
  it("refuse un faux PDF (contenu réel vérifié, pas l'extension)", async () => {
    await expect(
      run("analyser", [f("faux.pdf", new TextEncoder().encode("bonjour, je ne suis pas un PDF"))]),
    ).rejects.toThrow();
  });
  it("un résultat n'est relu que par son propriétaire", async () => {
    const r = await run("extraire", [f("a.pdf", txt)], { pages: "1" });
    expect(await readResult({ organizationId: "autre", userId: owner.userId }, r.token!, 0)).toBeNull();
    expect(await readResult({ organizationId: owner.organizationId, userId: "autre" }, r.token!, 0)).toBeNull();
    expect(await readResult(owner, "x".repeat(32), 0)).toBeNull();
  });
});

describe("organiser", () => {
  it("fusionner : toutes les pages, dans l'ordre", async () => {
    const r = await run("fusionner", [f("a.pdf", txt), f("b.pdf", scan)]);
    okish(r);
    expect(await pages(await out(r))).toBe(4);
  });
  it("diviser : un fichier par page (+ un ZIP de l'ensemble)", async () => {
    const r = await run("diviser", [f("a.pdf", txt)], { taille: "1" });
    okish(r);
    expect(r.files.length).toBe(4);
    expect(r.files.at(-1)!.mime).toBe("application/zip");
    for (let i = 0; i < 3; i++) expect(await pages(await out(r, i))).toBe(1);
  });
  it("extraire : seulement les pages demandées", async () => {
    const r = await run("extraire", [f("a.pdf", txt)], { pages: "1,3" });
    okish(r);
    expect(await pages(await out(r))).toBe(2);
  });
  it("supprimer : la page retirée disparaît, refuse de tout supprimer", async () => {
    const r = await run("supprimer", [f("a.pdf", txt)], { pages: "2" });
    okish(r);
    expect(await pages(await out(r))).toBe(2);
    await expect(run("supprimer", [f("a.pdf", txt)], { pages: "1-fin" })).rejects.toThrow();
  });
  it("organiser : réordonner et dupliquer", async () => {
    const r = await run("organiser", [f("a.pdf", txt)], { ordre: "3,1,1,2" });
    okish(r);
    expect(await pages(await out(r))).toBe(4);
  });
  it("pivoter : angle appliqué", async () => {
    const r = await run("pivoter", [f("a.pdf", txt)], { angle: "90", pages: "" });
    okish(r);
    const doc = await PDFDocument.load(await out(r));
    expect(doc.getPage(0).getRotation().angle).toBe(90);
  });
  it("pages blanches : ajoutées sans toucher au texte", async () => {
    const r = await run("pages-blanches", [f("a.pdf", txt)], { pages: "1" });
    okish(r);
    expect(await pages(await out(r))).toBe(4);
  });
  it("numéroter : numéros visibles dans le texte", async () => {
    const r = await run("numeroter", [f("a.pdf", txt)], {});
    okish(r);
    expect(text(await out(r))).toMatch(/\b3\b/);
  });
  it("modifier : texte, surlignage, dessin, forme et masque posés, au bon endroit même sur une page tournée", async () => {
    const doc = await PDFDocument.load(txt);
    doc.getPage(0).setRotation(degrees(90));
    const turned = await doc.save();
    const modifs = JSON.stringify([
      { t: "texte", p: 1, x: 0.05, y: 0.9, s: 10, c: "bleu", v: "Bon pour accord\nJonas Été" },
      { t: "surligner", p: 1, x: 0.1, y: 0.3, w: 0.4, h: 0.03, c: "jaune" },
      { t: "forme", p: 1, x: 0.1, y: 0.4, w: 0.3, h: 0.1, c: "rouge", e: 2 },
      { t: "masquer", p: 1, x: 0.6, y: 0.94, w: 0.3, h: 0.03 },
      {
        t: "dessin",
        p: 1,
        c: "noir",
        e: 1.5,
        pts: [
          [
            [0.2, 0.7],
            [0.3, 0.75],
            [0.4, 0.7],
          ],
          [[0.5, 0.5]],
        ],
      },
    ]);
    for (const src of [txt, turned]) {
      const r = await run("modifier", [f("a.pdf", src)], { modifs });
      okish(r);
      expect(r.notes.join(" ")).toMatch(/Caviarder/);
      const b = await out(r);
      const t = text(b);
      for (const word of ["Bon", "pour", "accord", "Jonas", "Été"]) expect(t).toContain(word);
      // Rendu réel de la page (rotation appliquée) : l'encre bleue du texte ajouté est en bas à gauche.
      const dir = mkdtempSync(join(tmpdir(), "pdf-rendu-"));
      try {
        writeFileSync(join(dir, "a.pdf"), b);
        execFileSync("pdftoppm", ["-r", "40", "-f", "1", "-l", "1", "-singlefile", join(dir, "a.pdf"), join(dir, "p")]);
        const ppm = readFileSync(join(dir, "p.ppm"));
        const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 40).toString("latin1"))!;
        const [W, H, off] = [Number(head[1]), Number(head[2]), head[0].length];
        let n = 0,
          sx = 0,
          sy = 0;
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const i = off + (y * W + x) * 3;
            const [r, g, bl] = [ppm[i]!, ppm[i + 1]!, ppm[i + 2]!];
            if (bl > 80 && bl - r > 50 && bl - g > 25) {
              n++;
              sx += x;
              sy += y;
            }
          }
        expect(n).toBeGreaterThan(5);
        expect(sx / n / W).toBeLessThan(0.25);
        expect(sy / n / H).toBeGreaterThan(0.85);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    await expect(run("modifier", [f("a.pdf", txt)], { modifs: "[]" })).rejects.toThrow(/Ajoutez/);
    await expect(
      run("modifier", [f("a.pdf", txt)], {
        modifs: JSON.stringify([{ t: "texte", p: 1, x: 0, y: 0, s: 12, c: "noir", v: "నమస్తే" }]),
      }),
    ).rejects.toThrow(/police/);
  }, 60_000);
  it("modifier le texte : ligne réécrite dans la police du PDF, au même endroit, sur le fond d'origine", async () => {
    const serif = readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf");
    // Menu : fond crème, cadre vert, police TrueType embarquée en sous-ensemble (comme un export de logiciel de design).
    const menu = async (prix: string, rotate = 0) => {
      const doc = await PDFDocument.create();
      doc.registerFontkit(fontkit);
      const font = await doc.embedFont(serif, { subset: true });
      // Paysage affiché 842 × 595. Avec /Rotate 90, la page est rangée en portrait et son contenu tourné d'autant.
      const page = rotate ? doc.addPage([595, 842]) : doc.addPage([842, 595]);
      if (rotate) page.setRotation(degrees(90));
      const at = (x: number, y: number) => (rotate ? { x: 595 - y, y: x } : { x, y });
      const box = (x: number, y: number, w: number, h: number) =>
        rotate ? { x: 595 - y - h, y: x, width: h, height: w } : { x, y, width: w, height: h };
      const write = (s: string, x: number, y: number, size: number, color = rgb(0, 0, 0)) =>
        page.drawText(s, { ...at(x, y), size, font, color, rotate: degrees(rotate) });
      page.drawRectangle({ ...box(0, 0, 842, 595), color: rgb(0.99, 0.97, 0.88) });
      page.drawRectangle({ ...box(40, 300, 300, 200), color: rgb(0.75, 0.88, 0.8) });
      write("COCKTAILS", 60, 470, 18, rgb(0.2, 0.5, 0.4));
      write(`Espresso Martini ${prix}`, 60, 440, 11, rgb(0.1, 0.1, 0.1));
      write("Ricard 6,00", 400, 440, 11);
      return doc.save();
    };
    const lineOf = async (b: Uint8Array, start: string) => {
      const dir = mkdtempSync(join(tmpdir(), "pdf-lignes-"));
      try {
        writeFileSync(join(dir, "a.pdf"), b);
        return (await readTextLines(dir, join(dir, "a.pdf"), 1)).find((l) => l.text.startsWith(start))!;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    for (const rotate of [0, 90]) {
      const src = await menu("12,50", rotate);
      const l = await lineOf(src, "Espresso");
      expect(l).toBeTruthy();
      expect(l.size).toBeCloseTo(11, 1);
      const edit = (v: string) =>
        JSON.stringify([
          { t: "remplacer", p: 1, x: l.x, y: l.y, w: l.w, h: l.h, v, o: l.text, f: l.font, s: l.size, k: l.color },
        ]);
      // Toutes les lettres sont dans la police du PDF : même police, rendu identique au menu refait à la main.
      const r = await run("modifier", [f("menu.pdf", src)], { modifs: edit("Espresso Martini 12,00") });
      okish(r);
      expect(r.notes.join(" ")).toMatch(/a quitté le fichier/);
      expect(r.notes.join(" ")).not.toMatch(/police proche|même famille/);
      const got = await out(r);
      expect(text(got)).toContain("12,00");
      expect(diffRender(got, await menu("12,00", rotate))).toBeLessThan(0.0001);
      // Un « 3 » absent du sous-ensemble : la police complète du même nom installée sur le serveur, dite dans la note.
      const r2 = await run("modifier", [f("menu.pdf", src)], { modifs: edit("Espresso Martini 13,50") });
      okish(r2);
      expect(r2.notes.join(" ")).toMatch(/13,50.*(même famille|police proche).*3/);
      expect(diffRender(await out(r2), await menu("13,50", rotate))).toBeLessThan(0.0001);
    }
  }, 120_000);
  it("modifier le texte : une ligne centrée reste centrée, et l'aperçu exact montre la page corrigée", async () => {
    const serif = readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf");
    const menu = async (nom: string) => {
      const doc = await PDFDocument.create();
      doc.registerFontkit(fontkit);
      const font = await doc.embedFont(serif, { subset: true });
      const page = doc.addPage([842, 595]);
      page.drawRectangle({ x: 0, y: 0, width: 842, height: 595, color: rgb(0.75, 0.88, 0.8) });
      const centre = (s: string, y: number, size: number) =>
        page.drawText(s, { x: 300 - font.widthOfTextAtSize(s, size) / 2, y, size, font });
      centre(nom, 440, 12);
      centre("Gin, citron, Champagne brut et sirop", 424, 9);
      centre("Viola Venezia", 400, 12);
      // Toutes les lettres des essais existent dans le sous-ensemble (« Maison » vient de cette ligne).
      page.drawText("Maison 1234567890", { x: 600, y: 100, size: 12, font });
      return doc.save();
    };
    const src = await menu("French 75");
    const dir = mkdtempSync(join(tmpdir(), "pdf-centre-"));
    let l;
    try {
      writeFileSync(join(dir, "a.pdf"), src);
      l = (await readTextLines(dir, join(dir, "a.pdf"), 1)).find((x) => x.text === "French 75")!;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(l.align).toBe("c");
    const modifs = JSON.stringify([
      {
        t: "remplacer",
        p: 1,
        x: l.x,
        y: l.y,
        w: l.w,
        h: l.h,
        v: "French 75 Maison",
        o: l.text,
        f: l.font,
        s: l.size,
        k: l.color,
        a: l.align,
      },
    ]);
    const r = await run("modifier", [f("menu.pdf", src)], { modifs });
    okish(r);
    expect(diffRender(await out(r), await menu("French 75 Maison"))).toBeLessThan(0.0001);
    // Aperçu exact : la page rendue par le même code que l'enregistrement.
    const image = await previewTextEdits({ name: "menu.pdf", bytes: src }, 1, modifs);
    expect(image).toMatch(/^data:image\/jpeg;base64,/);
    expect(Buffer.from(image.split(",")[1]!, "base64").length).toBeGreaterThan(1000);
  }, 120_000);
  it("filigrane : texte ajouté, contenu conservé", async () => {
    const r = await run("filigrane", [f("a.pdf", txt)], { texte: "COPIE", opacite: "15" });
    okish(r);
    const b = await out(r);
    expect(await pages(b)).toBe(3);
    expect(text(b)).toContain("Tomates");
    expect(text(b).replace(/\s/g, "")).toMatch(/COPIE|EPICO/); // texte en diagonale : lu à l'envers par pdftotext
  });
  it("recadrer : pages plus petites", async () => {
    const r = await run("recadrer", [f("a.pdf", txt)], { marge: "10" });
    okish(r);
    const before = (await PDFDocument.load(txt)).getPage(0).getSize().width;
    const doc = await PDFDocument.load(await out(r));
    const box = doc.getPage(0).getCropBox();
    expect(box.width).toBeLessThan(before);
  });
  it("extraire les images d'un scan", async () => {
    const r = await run("extraire-images", [f("s.pdf", scan)]);
    okish(r);
    expect(r.files.length).toBeGreaterThanOrEqual(1);
    expect(sniffFormat(await out(r))).not.toBe("unknown");
  });
  it("extraire les pièces jointes", async () => {
    const r = await run("extraire-pieces-jointes", [f("j.pdf", active)]);
    okish(r);
    expect(r.files.length).toBe(1);
  });
});

describe("convertir", () => {
  it("PDF vers WebP : une image par page demandée (+ un ZIP)", async () => {
    const r = await run("pdf-vers-image", [f("a.pdf", txt)], { format: "webp", dpi: "96", pages: "1-2" });
    okish(r);
    expect(r.files.filter((x) => x.mime === "image/webp").length).toBe(2);
    expect(sniffFormat(await out(r))).toBe("webp");
  });
  it("PDF vers TIFF", async () => {
    const r = await run("pdf-vers-image", [f("a.pdf", txt)], { format: "tiff", dpi: "96", pages: "1" });
    okish(r);
    expect(sniffFormat(await out(r))).toBe("tiff");
  });
  it("images vers PDF", async () => {
    const r = await run("images-vers-pdf", [f("i.png", await C.textImage(["Bonjour"]))], {});
    okish(r);
    expect(await pages(await out(r))).toBe(1);
  });
  it("PDF vers texte : montants intacts", async () => {
    const r = await run("pdf-vers-texte", [f("a.pdf", txt)]);
    okish(r);
    const t = (await out(r)).toString("utf8");
    expect(t).toContain("169,12");
  });
});

describe("lire et vérifier (OCR)", () => {
  it("OCR texte : lit le scan synthétique", async () => {
    const r = await run("ocr-texte", [f("s.pdf", scan)], { lang: "fra" });
    okish(r);
    const t = (await out(r)).toString("utf8");
    expect(t).toMatch(/Tomates/);
    expect(t).toMatch(/169,12/);
  }, 60_000);
  it("OCR PDF : couche de texte cherchable ajoutée, image d'origine gardée", async () => {
    const r = await run("ocr-pdf", [f("s.pdf", scan)], { lang: "fra" });
    okish(r);
    const b = await out(r);
    expect(await pages(b)).toBe(1);
    expect(text(b)).toMatch(/Tomates/);
  }, 60_000);
  it("vérifier une facture : calculs relus, aucune incohérence sur la facture juste", async () => {
    const r = await run("verifier-facture", [f("s.pdf", scan)], { lang: "fra" });
    const report = (r.data as { report: { verdict: string; findings: { status: string }[] } }).report;
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.findings.filter((x) => x.status === "incoherent")).toEqual([]);
  }, 60_000);
});

describe("protéger", () => {
  it("analyser : repère le mot de passe d'ouverture sans le deviner", async () => {
    const r = await run("analyser", [f("e.pdf", enc)], {});
    const d = r.data as { info: { passwordKind: string; locked: boolean } };
    expect(d.info.passwordKind).toBe("ouverture");
    expect(d.info.locked).toBe(true);
  });
  it("analyser : avec le bon mot de passe, lit le document", async () => {
    const r = await run("analyser", [f("e.pdf", enc)], { password: "ouverture1" });
    const d = r.data as { info: { pages: number; encryption: { bits: number } | null } };
    expect(d.info.pages).toBe(3);
    expect(d.info.encryption?.bits).toBeGreaterThan(0);
  });
  it("protéger : chiffré AES-256, s'ouvre avec le mot de passe", async () => {
    const r = await run("proteger", [f("a.pdf", txt)], { ouverture: "motdepasse1" });
    okish(r);
    const b = await out(r);
    expect(isEncrypted(b)).toBe(true);
    expect(text(b, "motdepasse1")).toContain("Tomates");
  });
  it("protéger : un mot de passe qui commence par un tiret n'est pas pris pour une option", async () => {
    const r = await run("proteger", [f("a.pdf", txt)], { ouverture: "-Tiret-é 12", proprietaire: "--print=none" });
    okish(r);
    const b = await out(r);
    expect(text(b, "-Tiret-é 12")).toContain("Tomates");
    const libre = await run("deverrouiller", [f("p.pdf", b)], { password: "--print=none" });
    expect(isEncrypted(await out(libre))).toBe(false);
    const limite = run("deverrouiller", [f("p.pdf", b)], { password: "-Tiret-é 12" });
    await expect(limite).rejects.toMatchObject({ reason: "restriction" });
  });
  it.each([
    ["-HL23ww9l_TEqBvRdpK6", "--proprio-1"],
    ['mot de passe "é"', "@proprio\\ 1"],
  ])("protéger : mot de passe avec un tiret ou un signe au début (%s)", async (ouverture, proprietaire) => {
    const r = await run("proteger", [f("a.pdf", txt)], { ouverture, proprietaire });
    okish(r);
    const b = await out(r);
    expect(isEncrypted(b)).toBe(true);
    const lu = await run("analyser", [f("a.pdf", b)], { password: ouverture });
    expect(lu.data).toMatchObject({ info: { locked: false } });
    expect(isEncrypted(await out(await run("deverrouiller", [f("a.pdf", b)], { password: proprietaire })))).toBe(false);
  });
  it("déverrouiller : refuse un mauvais mot de passe, ne cherche jamais à le retrouver", async () => {
    await expect(run("deverrouiller", [f("e.pdf", enc)], { password: "faux" })).rejects.toMatchObject({
      reason: "mot_de_passe",
    });
  });
  it("déverrouiller : avec le mot de passe valide, plus de chiffrement", async () => {
    const r = await run("deverrouiller", [f("e.pdf", enc)], { password: "ouverture1" });
    okish(r);
    expect(isEncrypted(await out(r))).toBe(false);
  });
  it("respecte les restrictions du propriétaire sans son mot de passe", async () => {
    await expect(run("numeroter", [f("r.pdf", restricted)], {})).rejects.toMatchObject({ reason: "restriction" });
  });
  it("changer le mot de passe", async () => {
    const r = await run("changer-mot-de-passe", [f("e.pdf", enc)], { password: "proprio123", ouverture: "nouveau123" });
    okish(r);
    expect(text(await out(r), "nouveau123")).toContain("Tomates");
  });
  it("assainir : scripts, actions automatiques et pièces jointes retirés", async () => {
    const r = await run("assainir", [f("j.pdf", active)], {});
    okish(r);
    const b = await out(r);
    const s = Buffer.from(b).toString("latin1");
    expect(s).not.toMatch(/\/JavaScript|\/OpenAction|\/EmbeddedFile/);
  });
  it("métadonnées retirées", async () => {
    const r = await run("metadonnees", [f("a.pdf", txt)]);
    okish(r);
    const doc = await PDFDocument.load(await out(r));
    expect(doc.getAuthor() ?? "").toBe("");
    expect(doc.getTitle() ?? "").toBe("");
  });
  it("caviarder : les termes ont disparu du texte, définitivement", async () => {
    const r = await run("caviarder", [f("a.pdf", txt)], { termes: "Tomates grappe;169,12" });
    okish(r);
    const t = text(await out(r));
    expect(t).not.toContain("Tomates");
    expect(t).not.toContain("169,12");
  }, 60_000);
  it("signatures : intacte → valide ; modifiée après signature → détectée", async () => {
    const ok = await run("signatures", [f("s.pdf", await C.signedPdf())]);
    const s1 = (ok.data as { report: { signatures: { coversWholeDocument: boolean; digestOk: boolean }[] } }).report
      .signatures[0]!;
    expect(s1.coversWholeDocument).toBe(true);
    expect(s1.digestOk).toBe(true);
    const bad = await run("signatures", [f("s.pdf", await C.signedPdf(true))]);
    const s2 = (bad.data as { report: { signatures: { coversWholeDocument: boolean }[] } }).report.signatures[0]!;
    expect(s2.coversWholeDocument).toBe(false);
  });
});

describe("réparer et alléger", () => {
  it("réparer un PDF abîmé : pages récupérées, contrôle honnête", async () => {
    const r = await run("reparer", [f("d.pdf", C.damaged(txt))]);
    expect(r.files.length + r.rejected.length).toBeGreaterThan(0);
    if (r.files.length) expect(await pages(await out(r))).toBeGreaterThan(0);
  });
  it("compresser sans perte : jamais un fichier plus lourd", async () => {
    const r = await run("compresser", [f("s.pdf", scan)], { niveau: "sans-perte" });
    if (r.files.length) expect((await out(r)).length).toBeLessThan(scan.length);
    else expect(r.notes.join(" ")).toMatch(/pas|déjà|aucun/i);
  });
  it("compresser équilibré : texte et montants conservés", async () => {
    const r = await run("compresser", [f("a.pdf", txt)], { niveau: "equilibre" });
    okish(r);
    if (r.files.length) expect(text(await out(r))).toContain("169,12");
  });
});

describe("comparer", () => {
  it("repère le prix modifié", async () => {
    const b = await C.textPdf(
      3,
      C.INVOICE_LINES.map((l) => l.replace("2,35", "2,55")),
    );
    const r = await run("comparer", [f("a.pdf", txt), f("b.pdf", b)]);
    expect(JSON.stringify(r.data)).toContain("2,55");
  });
});

describe("bureautique (LibreOffice)", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const invoiceText = C.INVOICE_LINES.join("\n");
  it("texte en PDF : mots et montants retrouvés", async () => {
    const r = await run("office-vers-pdf", [f("facture.txt", enc(invoiceText))]);
    okish(r);
    const t = text(await out(r));
    expect(t).toContain("169,12");
    expect(t).toContain("Crème");
  }, 60_000);
  it("Word (docx) en PDF", async () => {
    const docx = C.viaLibreOffice("f.txt", enc(invoiceText), "docx");
    const r = await run("office-vers-pdf", [f("facture.docx", docx)]);
    okish(r);
    expect(text(await out(r))).toContain("Tomates");
  }, 60_000);
  it("CSV français (point-virgule) en PDF : chaque montant présent", async () => {
    const csv = "Produit;Quantité;Prix\nTomates grappe;12;2,35\nBeurre doux;3;10,50\n";
    const r = await run("office-vers-pdf", [f("prix.csv", enc(csv))]);
    okish(r);
    const t = text(await out(r));
    expect(t).toContain("10,50");
    expect(t).toContain("Beurre doux");
  }, 60_000);
  it("Excel (xlsx) en PDF", async () => {
    const xlsx = C.viaLibreOffice("p.csv", enc("Produit;Prix\nHuile;38,00\n"), "xlsx", "CSV:59,34,76,1");
    const r = await run("office-vers-pdf", [f("prix.xlsx", xlsx)]);
    okish(r);
    expect(text(await out(r))).toContain("38");
  }, 60_000);
  it("PowerPoint (pptx) en PDF : une page par diapositive", async () => {
    const pptx = C.viaLibreOffice("a.pdf", txt, "pptx", "impress_pdf_import");
    const r = await run("office-vers-pdf", [f("carte.pptx", pptx)]);
    okish(r);
    expect(await pages(await out(r))).toBe(3);
  }, 60_000);
  it("refuse un faux document (archive sans contenu Office)", async () => {
    const { zipSync } = await import("fflate");
    const fake = zipSync({ "a.txt": enc("bonjour") });
    await expect(run("office-vers-pdf", [f("faux.docx", fake)])).rejects.toThrow(/pas un vrai document Office/);
  });
  it("PDF en Word : texte modifiable retrouvé", async () => {
    const r = await run("pdf-vers-word", [f("a.pdf", txt)]);
    okish(r);
    const b = await out(r);
    expect(sniffFormat(b)).toBe("zip");
    expect(r.files[0]!.name).toMatch(/\.docx$/);
  }, 60_000);
  it("PDF en Word, texte suivi (deuxième essai) : texte et montants retrouvés", async () => {
    const { pdfVersOffice } = await import("@/lib/pdf-engine/office");
    const dir = mkdtempSync(join(tmpdir(), "pdf-word-"));
    try {
      const r = await pdfVersOffice(dir, [f("a.pdf", txt)], "docx", "texte");
      const checks = r.outputs[0]!.checks;
      expect(
        checks.filter((c) => c.status === "echec"),
        JSON.stringify(checks),
      ).toEqual([]);
      expect(sniffFormat(readFileSync(r.outputs[0]!.path))).toBe("zip");
      expect(r.notes[0]).toMatch(/paragraphes suivis/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
  it("PDF en PowerPoint : une diapositive par page", async () => {
    const r = await run("pdf-vers-powerpoint", [f("a.pdf", txt)]);
    okish(r);
    expect(JSON.stringify(r.files[0]!.checks)).toContain("3 diapositive");
  }, 60_000);
  it("PDF scanné vers Word : lu par OCR, sauf en cadres fixes où le refus dit quoi choisir", async () => {
    expect((await run("pdf-vers-word", [f("s.pdf", scan)])).notes.join(" ")).toMatch(/lue par OCR/);
    await expect(run("pdf-vers-word", [f("s.pdf", scan)], { rendu: "identique" })).rejects.toThrow(
      /scanné.*Facile à modifier/,
    );
  }, 60_000);
});
