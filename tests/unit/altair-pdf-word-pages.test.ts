import { parMorceaux } from "@/lib/files/par-morceaux";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { docx, PAGE_MARK, PAGES_MARK, type Item, type Para, type Table } from "@/lib/pdf-engine/docx";
import type { PlacedWord } from "@/lib/pdf-engine/rows";
import { flowPages, takeBand } from "@/lib/pdf-engine/word-flow";
import { gatherSigns, markedWords, pageItems, solidLine, type WordPage } from "@/lib/pdf-engine/word-layout";

// Chantier 20, tour 43 : ce qui passe d'une page à l'autre dans « PDF en Word ».
const line = (text: string, y: number, x = 50, h = 10): PlacedWord[] => {
  let at = x;
  return text.split(" ").map((t) => {
    const w = { x0: at, y0: y, x1: at + t.length * h * 0.5, y1: y + h, text: t };
    at = w.x1 + 3;
    return w;
  });
};
const page = (...lines: PlacedWord[][]): WordPage => ({
  w: 600,
  h: 800,
  blocks: lines.map((l) => [l]),
  zones: [],
  images: [],
});
const read = (p: WordPage) => p.blocks.map((b) => b.map((l) => l.map((w) => w.text).join(" ")).join("\n"));
const none = () => undefined;
const body = (i: number) => line(`Texte propre à la page ${"abcdef"[i]} et rien d'autre`, 300 + i * 7);

const band = (...args: Parameters<typeof takeBand>) => parMorceaux(takeBand(...args));

describe("en-tête et pied communs", () => {
  const contract = (n: number, from = 1) =>
    Array.from({ length: n }, (_, i) =>
      page(line("Contrat de prestation", 30), body(i), line(`Page ${i + from} sur ${n}`, 770, 280)),
    );
  it("quittent le texte, et le numéro devient un repère", async () => {
    const pages = contract(3);
    const top = (await band(pages, none, "top", 1, 3))!;
    const bottom = (await band(pages, none, "bottom", 1, 3))!;
    expect(read(top.page)).toEqual(["Contrat de prestation"]);
    expect(read(bottom.page)).toEqual([`Page ${PAGE_MARK} sur ${PAGES_MARK}`]);
    expect([top.cover, bottom.cover, bottom.shift]).toEqual([false, false, 0]);
    expect(pages.map((p) => read(p).length)).toEqual([1, 1, 1]);
  });
  it("couverture sans en-tête : elle garde tout son texte", async () => {
    const pages = [page(line("Couverture", 30, 200), body(5)), ...contract(3)];
    expect(await band(pages, none, "top", 1, 4)).toMatchObject({ cover: true, from: 1 });
    expect(await band(pages, none, "bottom", 1, 4)).toMatchObject({ cover: true, shift: -1 });
    expect(read(pages[0]!)).toHaveLength(2);
  });
  it("un nombre qui change sans être un numéro de page reste dans sa page", async () => {
    const pages = ["412", "97"].map((n, i) => page(line(`Total reporté ${n}`, 30), body(i)));
    expect(await band(pages, none, "top", 1, 2)).toBeNull();
    expect(read(pages[0]!)[0]).toBe("Total reporté 412");
  });
  it("un même formulaire en deux exemplaires n'est pas un en-tête", async () => {
    const form = () =>
      page(line("Relevé des températures", 30), line("Chambre froide", 150), line("Congélateur", 190), body(0));
    expect(await band([form(), form()], none, "top", 1, 2)).toBeNull();
  });
  it("« Fiche 1 », « Fiche 2 » en gros est un titre, pas un numéro de page", async () => {
    const pages = [1, 2, 3].map((n) =>
      page(line(`Fiche ${n}`, 30, 50, 18), body(n), line("suite du texte de la page", 500)),
    );
    expect(await band(pages, none, "top", 1, 3)).toBeNull();
  });
  it("les titres d'un tableau répétés en haut de page restent avec lui", async () => {
    const pages = [0, 1].map((i) => {
      const cells = [
        ["Produit", "Prix"],
        [i ? "Riz" : "Sel", i ? "2,50" : "1,10"],
        [i ? "Thé" : "Blé", i ? "8,40" : "3,20"],
      ];
      return page(...cells.map((c, r) => [...line(c[0]!, 30 + r * 14), ...line(c[1]!, 30 + r * 14, 300)]));
    });
    expect(await band(pages, none, "top", 1, 2)).toBeNull();
  });
});

const para = (text: string, more: Partial<Para> = {}): Para => ({
  kind: "para",
  runs: [{ text, bold: false, italic: false, size: 11, font: "Arial", color: "000000" }],
  ...{ align: "left", line: 13, before: 5, left: 0, right: 0, first: 0, title: 0, shade: null },
  ...more,
});
const grid = (rows: string[][]): Table => ({
  kind: "table",
  ...{ left: 0, cols: [100, 100], borders: true, before: 0 },
  rows: rows.map((r) => ({
    height: 15,
    cells: r.map((t) => ({ span: 1, down: null, content: [para(t)], shade: null })),
  })),
});
const texts = (items: Item[]) => items.map((x) => (x.kind === "para" ? x.runs.map((r) => r.text).join("") : x.kind));

describe("suite d'une page à l'autre", () => {
  const cut = "Le prestataire remet chaque semaine au client un relevé des";
  it("phrase coupée : un seul paragraphe", () => {
    const { pages, joined } = flowPages([[para(cut)], [para("heures faites."), para("Fin.")]], [740, 200], 800);
    expect(pages.map(texts)).toEqual([[`${cut} heures faites.`, "Fin."]]);
    expect(joined).toBe(1);
  });
  it("mot coupé recollé", () => {
    const { pages } = flowPages([[para(`${cut} tempé-`)], [para("ratures du mois.")]], [740, 200], 800);
    expect(texts(pages[0]!)).toEqual([`${cut} températures du mois.`]);
  });
  it("page finie avant le bas : le saut de page reste", () => {
    const { pages } = flowPages([[para("Fin du lot.")], [para("Annexe")], [para("Suite")]], [500, 740, 100], 800);
    expect(pages.map(texts)).toEqual([["Fin du lot."], ["Annexe", "Suite"]]);
  });
  it("mille pages d'une même phrase : rien n'est recopié, les pages d'origine restent intactes", () => {
    const many = Array.from({ length: 1000 }, () => {
      const p = para("mot ".repeat(15));
      return [{ ...p, runs: Array.from({ length: 500 }, () => ({ ...p.runs[0]!, text: "mot " })) }];
    });
    const start = performance.now();
    const { pages, joined } = flowPages(many, Array(1000).fill(740), 800);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(joined).toBe(999);
    expect(pages).toHaveLength(1);
    expect((pages[0]![0] as { runs: unknown[] }).runs).toHaveLength(500_000);
    expect(many[0]![0]!.runs).toHaveLength(500);
  });
  it("document court : rien n'est réuni", () => {
    expect(flowPages([[para("Un.")], [para("Deux.")]], [300, 200], 800).pages).toHaveLength(2);
  });
  it("tableau continué : ses titres ne sont écrits qu'une fois, et Word les répète", () => {
    const head = ["Produit", "Prix"];
    const { pages } = flowPages([[grid([head, ["Riz", "2"]])], [grid([head, ["Sel", "1"]])]], [740, 200], 800);
    const [t] = pages[0] as [Table];
    expect(t.rows).toHaveLength(3);
    expect(t.head).toBe(1);
  });
  it("deux tableaux aux colonnes différentes restent deux tableaux", () => {
    const other = { ...grid([["a", "b"]]), cols: [50, 150] };
    expect(flowPages([[grid([["a", "b"]])], [other]], [740, 200], 800).pages.flat()).toHaveLength(2);
  });
});

describe("souligné, barré, exposant", () => {
  const words = line("prix cent euros par jour", 100);
  const rule = { at: 106, from: words[1]!.x0, to: words[2]!.x1 };
  it("trait qui traverse deux mots : barrés, et eux seuls", () => {
    const marks = markedWords(words, [rule]);
    expect([...marks].map(([w, m]) => [w.text, m])).toEqual([
      ["cent", "strike"],
      ["euros", "strike"],
    ]);
  });
  it("trait plus long que les mots (bord de tableau) : rien", () => {
    expect(markedWords(words, [{ ...rule, to: 500 }]).size).toBe(0);
  });
  it("trait absent de la page sans texte (barre d'un « 4 ») ou interrompu : ce n'est pas un trait", () => {
    const [width, height] = [600, 200];
    const image = { width, height, per: 1 as const, data: new Uint8Array(width * height).fill(255) };
    expect(solidLine(image, 1, rule)).toBe(false);
    image.data.fill(0, 106 * width + Math.floor(rule.from), 106 * width + Math.ceil(rule.to));
    expect(solidLine(image, 1, rule)).toBe(true);
    image.data.fill(255, 106 * width + Math.floor(rule.from) + 5, 106 * width + Math.floor(rule.from) + 25);
    expect(solidLine(image, 1, rule)).toBe(false);
  });
  it("« m² » reste un seul mot, le 2 en exposant", () => {
    const l = line("surface de 25 m", 100);
    const m = l.at(-1)!;
    l.push({ x0: m.x1, y0: 99, x1: m.x1 + 3, y1: 105, text: "2" });
    l.push({ x0: m.x1 + 3, y0: 100, x1: m.x1 + 6, y1: 110, text: "," });
    const [p] = pageItems({ ...page(l), blocks: gatherSigns([[l]]) }, undefined, undefined, {
      left: 40,
      right: 40,
      top: 40,
    }) as [Para];
    expect(p.runs.map((r) => [r.text, r.lift])).toEqual([
      ["surface de 25 m", undefined],
      ["2", "up"],
      [",", undefined],
    ]);
  });
});

it("Word reçoit un vrai en-tête, un vrai pied et des numéros qui se recalculent", () => {
  const files = unzipSync(
    docx(
      [
        {
          ...{ w: 600, h: 800, margin: { top: 60, right: 40, bottom: 60, left: 40 }, pages: [[para("Texte")]] },
          top: { items: [para("Contrat")], edge: 30, cover: true },
          bottom: { items: [para(`Page ${PAGE_MARK} sur ${PAGES_MARK}`)], edge: 20, cover: false },
          start: 0,
        },
        { w: 800, h: 600, margin: { top: 60, right: 40, bottom: 60, left: 40 }, pages: [[para("Annexe")]] },
      ],
      "Titre",
    ),
  );
  const xml = (name: string) => strFromU8(files[`word/${name}`]!);
  const main = xml("document.xml");
  expect(main).toMatch(/<w:pgNumType w:start="0"\/><w:titlePg\/>/);
  const target = (kind: string, type: string, at = 0) => {
    const id = [...main.matchAll(new RegExp(`<w:${kind}Reference w:type="${type}" r:id="(\\w+)"`, "g"))][at]![1];
    return xml(new RegExp(`Id="${id}"[^>]*Target="([^"]+)"`).exec(xml("_rels/document.xml.rels"))![1]!);
  };
  expect(target("header", "default")).toContain("Contrat");
  expect(target("header", "first")).not.toContain("Contrat");
  expect(target("footer", "first")).toMatch(/ PAGE .* NUMPAGES /s);
  // La section suivante, sans en-tête, ne reprend pas celui d'avant.
  expect(target("header", "default", 1)).not.toContain("Contrat");
  for (const name of Object.keys(files).filter((f) => /(header|footer)\d/.test(f)))
    expect(strFromU8(files["[Content_Types].xml"]!)).toContain(`/${name}"`);
});
