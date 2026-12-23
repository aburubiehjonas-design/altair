/** Chantier 20, lot 3 : images, champs et notes dans « Modifier ». Rendu réel par Poppler, documents fictifs. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PDFDocument,
  StandardFonts,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
} from "pdf-lib";
import { describe, expect, it } from "vitest";
import { toPdfPoint } from "@/lib/pdf-engine/annotate";
import { renderPage } from "@/lib/pdf-engine/preview";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { previewTextEdits } from "@/lib/pdf-engine/tools";

const owner = { organizationId: "org-lot3", userId: "u-lot3" };
const f = (name: string, bytes: Uint8Array) => ({ name, bytes });
async function edit(pdf: Uint8Array, modifs: unknown[], images: Uint8Array[] = []): Promise<Buffer> {
  const files = [f("a.pdf", pdf), ...images.map((b, i) => f(`i${i}.png`, b))];
  const r = await runPdfTool(owner, "modifier", files, { modifs: JSON.stringify(modifs) });
  expect(r.token, JSON.stringify(r.rejected)).toBeTruthy();
  return (await readResult(owner, r.token!, 0))!.data;
}
async function square(color: string, w = 100, h = 100): Promise<Buffer> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  // Coin haut gauche noir : dit si l'image est droite.
  g.fillStyle = "#000";
  g.fillRect(0, 0, w / 4, h / 4);
  return c.encode("png");
}
const inDir = <T>(fn: (d: string) => T): T => {
  const d = mkdtempSync(join(tmpdir(), "lot3-"));
  try {
    return fn(d);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
};
/** Couleur de la page affichée au point (fractions) : « rouge », « vert », « bleu », « noir » ou « blanc ». */
async function colorAt(pdf: Uint8Array, x: number, y: number, page = 1): Promise<string> {
  const png = inDir((d) => {
    writeFileSync(join(d, "a.pdf"), pdf);
    execFileSync("pdftoppm", [
      ...["-cropbox", "-r", "50", "-png", "-singlefile", "-f", String(page), "-l", String(page)],
      ...[join(d, "a.pdf"), join(d, "p")],
    ]);
    return readFileSync(join(d, "p.png"));
  });
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const img = await loadImage(png);
  const c = createCanvas(img.width, img.height);
  c.getContext("2d").drawImage(img, 0, 0);
  const [r, g, b] = c.getContext("2d").getImageData(Math.floor(x * img.width), Math.floor(y * img.height), 1, 1).data;
  const on = [r! > 128, g! > 100, b! > 128].map(Number).join("");
  return { "100": "rouge", "010": "vert", "001": "bleu", "000": "noir", "111": "blanc" }[on] ?? on;
}
const imagesIn = (pdf: Uint8Array) =>
  inDir((d) => {
    writeFileSync(join(d, "a.pdf"), pdf);
    return (
      execFileSync("qpdf", ["--qdf", "--object-streams=disable", join(d, "a.pdf"), "-"], { maxBuffer: 1e8 })
        .toString("latin1")
        .split("/Subtype /Image").length - 1
    );
  });

/** Deux pages : la même image rouge (cadre 60-160 × 600-700), une bleue découpée sur la première. */
async function album(rot = 0): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const red = await d.embedPng(await square("#f00"));
  const blue = await d.embedPng(await square("#00f"));
  for (const n of [1, 2]) {
    const page = d.addPage([400, 800]);
    page.setRotation(degrees(rot));
    page.drawText(`Page (${n}) 12,50 \\ Do`, { x: 60, y: 760, size: 14, font });
    page.drawImage(red, { x: 60, y: 600, width: 100, height: 100 });
    if (n === 2) continue;
    page.pushOperators(pushGraphicsState(), rectangle(200, 300, 100, 100), clip(), endPath());
    page.drawImage(blue, { x: 200, y: 300, width: 100, height: 100 });
    page.pushOperators(popGraphicsState());
  }
  return d.save();
}
const round = (o: { x: number; y: number; w: number; h: number }) =>
  [o.x, o.y, o.w, o.h].map((v) => Math.round(v * 1000) / 1000);

describe("images du document", () => {
  it("cadres lus au bon endroit, page droite ou tournée", async () => {
    const at = async (rot: number) => (await renderPage(f("a.pdf", await album(rot)), 1)).images.map(round);
    expect(await at(0)).toEqual([
      [0.15, 0.125, 0.25, 0.125],
      [0.5, 0.5, 0.25, 0.125],
    ]);
    for (const rot of [90, 180, 270]) {
      const pdf = await album(rot);
      const { images } = await renderPage(f("a.pdf", pdf), 1);
      expect(await colorAt(pdf, images[0]!.x + images[0]!.w / 2, images[0]!.y + images[0]!.h / 2), `${rot}`).toBe(
        "rouge",
      );
      expect(await colorAt(pdf, images[1]!.x + images[1]!.w / 2, images[1]!.y + images[1]!.h / 2), `${rot}`).toBe(
        "bleu",
      );
    }
  });
  it("déplacer et agrandir : à la nouvelle place, plus rien à l'ancienne, l'autre page intacte", async () => {
    for (const rot of [0, 90]) {
      const pdf = await album(rot);
      const b = await edit(pdf, [{ t: "image-doc", p: 1, k: 0, x: 0.6, y: 0.7, w: 0.3, h: 0.2 }]);
      expect(await colorAt(b, 0.75, 0.8)).toBe("rouge");
      const [old] = (await renderPage(f("a.pdf", pdf), 1)).images;
      expect(await colorAt(b, old!.x + old!.w / 2, old!.y + old!.h / 2)).toBe("blanc");
      expect(await colorAt(b, old!.x + old!.w / 2, old!.y + old!.h / 2, 2)).toBe("rouge");
    }
  });
  it("image sous un découpage : visible en entier une fois déplacée", async () => {
    const b = await edit(await album(), [{ t: "image-doc", p: 1, k: 1, x: 0.1, y: 0.7, w: 0.25, h: 0.125 }]);
    expect(await colorAt(b, 0.225, 0.78)).toBe("bleu");
    expect(await colorAt(b, 0.625, 0.56)).toBe("blanc");
  });
  it("retirer : l'image quitte vraiment le fichier quand plus rien ne l'utilise", async () => {
    const pdf = await album();
    const gone = { t: "image-doc", x: 0, y: 0, w: 0.1, h: 0.1, d: true };
    expect(imagesIn(pdf)).toBe(2);
    expect(imagesIn(await edit(pdf, [{ ...gone, p: 1, k: 1 }]))).toBe(1);
    // La rouge sert aussi en page 2 : elle reste dans le fichier.
    const b = await edit(pdf, [{ ...gone, p: 1, k: 0 }]);
    expect(await colorAt(b, 0.3, 0.2)).toBe("blanc");
    expect(await colorAt(b, 0.3, 0.2, 2)).toBe("rouge");
  });
  it("remplacer : droite et sans déformation, même sur une page tournée", async () => {
    for (const rot of [0, 90, 270]) {
      const pdf = await album(rot);
      const [old] = (await renderPage(f("a.pdf", pdf), 1)).images;
      const { k, ...box } = old!;
      const b = await edit(pdf, [{ t: "image-doc", p: 1, k, i: 0, ...box }], [await square("#0a0", 200, 100)]);
      const mid = box.y + box.h / 2;
      expect(await colorAt(b, box.x + box.w * 0.6, mid), `${rot}`).toBe("vert");
      // Deux fois plus large que haute, dans un carré : bandes vides en haut et en bas, coin noir en haut à gauche.
      expect(await colorAt(b, box.x + box.w * 0.6, box.y + box.h * 0.1), `${rot}`).toBe("blanc");
      expect(await colorAt(b, box.x + box.w * 0.1, box.y + box.h * 0.32), `${rot}`).toBe("noir");
    }
  });
  it("ajouter une image, droite, à la place choisie", async () => {
    for (const rot of [0, 180]) {
      const b = await edit(
        await album(rot),
        [{ t: "image", p: 2, i: 0, x: 0.5, y: 0.4, w: 0.4, h: 0.2 }],
        [await square("#0a0")],
      );
      expect(await colorAt(b, 0.8, 0.5, 2)).toBe("vert");
      expect(await colorAt(b, 0.52, 0.41, 2)).toBe("noir");
    }
  });
  it("aperçu exact avec une image déplacée ; image manquante ou disparue refusée", async () => {
    const pdf = f("a.pdf", await album());
    const move = { t: "image-doc", p: 2, k: 0, x: 0.6, y: 0.7, w: 0.3, h: 0.2 };
    expect(await previewTextEdits(pdf, 2, JSON.stringify([move]))).toMatch(/^data:image\/jpeg/);
    await expect(edit(pdf.bytes, [{ ...move, i: 3 }])).rejects.toThrow(/manque/);
    await expect(edit(pdf.bytes, [{ ...move, k: 9 }])).rejects.toThrow(/rouvrez/);
  });
});

describe("champs et notes", () => {
  it("remplit texte, case et liste ; valeurs relues dans le fichier", async () => {
    const d = await PDFDocument.create();
    const page = d.addPage([400, 400]);
    const form = d.getForm();
    form.createTextField("nom").addToPage(page, { x: 40, y: 300, width: 200, height: 24 });
    form.createCheckBox("accord").addToPage(page, { x: 40, y: 250, width: 20, height: 20 });
    const list = form.createDropdown("poste");
    list.addOptions(["Salle", "Cuisine"]);
    list.addToPage(page, { x: 40, y: 200, width: 120, height: 24 });
    const pdf = await d.save();
    const { fields } = await renderPage(f("a.pdf", pdf), 1);
    expect(fields.map((x) => [x.name, x.kind])).toEqual([
      ["nom", "texte"],
      ["accord", "case"],
      ["poste", "liste"],
    ]);
    expect(fields[2]!.choices).toEqual(["Salle", "Cuisine"]);
    const b = await edit(pdf, [
      { t: "champ", p: 1, n: "nom", v: "Zoé Exemple" },
      { t: "champ", p: 1, n: "accord", v: "1" },
      { t: "champ", p: 1, n: "poste", v: "Cuisine" },
    ]);
    const again = (await PDFDocument.load(b)).getForm();
    expect(again.getTextField("nom").getText()).toBe("Zoé Exemple");
    expect(again.getCheckBox("accord").isChecked()).toBe(true);
    expect(again.getDropdown("poste").getSelected()).toEqual(["Cuisine"]);
    await expect(edit(pdf, [{ t: "champ", p: 1, n: "poste", v: "Plonge" }])).rejects.toThrow(/Plonge/);
    await expect(edit(pdf, [{ t: "champ", p: 1, n: "absent", v: "x" }])).rejects.toThrow(/absent/);
  });
  it("note : annotation standard, avec son texte accentué", async () => {
    for (const rot of [0, 90, 180, 270]) {
      const b = await edit(await album(rot), [
        { t: "note", p: 1, x: 0.5, y: 0.5, c: "jaune", v: "À revoir avec l'équipe" },
      ]);
      const page = (await PDFDocument.load(b)).getPage(0);
      expect(page.node.Annots()!.size()).toBe(1);
      // Chaque lecteur dessine son propre pictogramme, à une vingtaine de points près : il doit être là, tout près.
      const [w, h] = rot % 180 ? [800, 400] : [400, 800];
      const seen: string[] = [];
      for (const dx of [5, 12, 26, 34])
        for (const dy of [6, 12, 26, 34]) seen.push(await colorAt(b, 0.5 + dx / w!, 0.5 + dy / h!));
      expect(
        seen.some((c) => c !== "blanc"),
        `${rot}`,
      ).toBe(true);
    }
  });
});

describe("ligne réécrite", () => {
  it("page sans fond peint (cas courant) : l'ancienne ligne ne se voit plus dessous", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    d.addPage([400, 400]).drawText("MMMMMMMMMMMMMMMM", { x: 40, y: 300, size: 24, font });
    const pdf = await d.save();
    const l = (await renderPage(f("a.pdf", pdf), 1)).lines[0]!;
    const b = await edit(pdf, [
      {
        t: "remplacer",
        p: 1,
        x: l.x,
        y: l.y,
        w: l.w,
        h: l.h,
        v: "I",
        o: l.text,
        f: l.font,
        s: l.size,
        k: l.color,
        a: "g",
      },
    ]);
    const seen: string[] = [];
    for (let i = 0; i < 24; i++) seen.push(await colorAt(b, l.x + l.w * (0.3 + i * 0.02), l.y + l.h * 0.5));
    expect(new Set(seen)).toEqual(new Set(["blanc"]));
    // Contrôle : sur l'original, ces mêmes points tombent bien sur des lettres.
    const before: string[] = [];
    for (let i = 0; i < 24; i++) before.push(await colorAt(pdf, l.x + l.w * (0.3 + i * 0.02), l.y + l.h * 0.5));
    expect(before).toContain("noir");
  });
});

describe("l'ancienne ligne quitte le fichier", () => {
  const read = (pdf: Uint8Array) =>
    inDir((d) => {
      writeFileSync(join(d, "a.pdf"), pdf);
      return execFileSync("pdftotext", ["-layout", join(d, "a.pdf"), "-"]).toString();
    });
  const strings = (pdf: Uint8Array) =>
    inDir((d) => {
      writeFileSync(join(d, "a.pdf"), pdf);
      return execFileSync("qpdf", ["--qdf", "--object-streams=disable", join(d, "a.pdf"), "-"]).toString("latin1");
    });
  const change = async (pdf: Uint8Array, was: string, v: string) => {
    const l = (await renderPage(f("a.pdf", pdf), 1)).lines.find((x) => x.text.includes(was))!;
    return {
      t: "remplacer",
      p: 1,
      x: l.x,
      y: l.y,
      w: l.w,
      h: l.h,
      v,
      o: l.text,
      f: l.font,
      s: l.size,
      k: l.color,
      a: "g",
    };
  };
  it("prix corrigé : introuvable ensuite, les autres lignes ne bougent pas, à plat ou tourné", async () => {
    for (const rot of [0, 90, 180, 270]) {
      const d = await PDFDocument.create();
      const font = await d.embedFont(StandardFonts.Helvetica);
      const page = d.addPage([400, 400]);
      page.setRotation(degrees(rot));
      ["Canard 18,50", "Boeuf 21,00", "Riz 4,00"].forEach((t, i) =>
        // Écrit droit pour celui qui regarde la page tournée.
        page.drawText(t, {
          ...toPdfPoint(0.15, 0.25 + i * 0.08, { x: 0, y: 0, width: 400, height: 400 }, rot),
          size: 14,
          font,
          rotate: degrees(rot),
        }),
      );
      const pdf = await d.save();
      const files = [f("a.pdf", pdf)];
      const modifs = JSON.stringify([await change(pdf, "Boeuf", "Boeuf 24,00")]);
      const r = await runPdfTool(owner, "modifier", files, { modifs });
      expect(r.verdict, JSON.stringify(r.rejected)).toBe("ok");
      expect(r.notes.join(" ")).toContain("a quitté le fichier");
      const b = (await readResult(owner, r.token!, 0))!.data;
      const text = read(b);
      expect(text).toContain("24,00");
      expect(text).not.toContain("21,00");
      expect(text).toContain("Canard 18,50");
      // Ni dans un ancien contenu oublié dans le fichier.
      expect(strings(b)).not.toContain(Buffer.from("21,00").toString("hex").toUpperCase());
    }
  });
  it("deux colonnes écrites d'un bloc : rien ne disparaît, l'ancienne ligne est couverte et c'est dit", async () => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const page = d.addPage([500, 300]);
    page.drawText(`Gauche 1${" ".repeat(40)}Droite 2`, { x: 40, y: 200, size: 12, font });
    page.drawText("Autre ligne du document", { x: 40, y: 150, size: 12, font });
    const pdf = await d.save();
    const r = await runPdfTool(owner, "modifier", [f("a.pdf", pdf)], {
      modifs: JSON.stringify([await change(pdf, "Gauche", "Milieu 1")]),
    });
    const text = read((await readResult(owner, r.token!, 0))!.data);
    expect(text).toContain("Droite 2");
    expect(text).toContain("Milieu 1");
    expect(r.notes.join(" ")).toContain("reste dessous");
  });
});
