import { expect, it } from "vitest";
import { damagedPages } from "@/lib/pdf-engine/damage";
import { dictEntries, rescuedPages } from "@/lib/pdf-engine/page-rescue";
import { parMorceaux } from "@/lib/files/par-morceaux";

const pdf = (...objects: string[]) =>
  Buffer.from(`%PDF-1.4\n${objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("")}`, "latin1");
const page = (parent: number, more = "") => `<</Type/Page/Parent ${parent} 0 R${more}>>`;
const rescued = async (bytes: Buffer) => {
  const r = await parMorceaux(rescuedPages(bytes));
  return r && { pages: r.pages, text: r.bytes.toString("latin1").slice(bytes.length) };
};

it("dictionnaire : seules les entrées de premier niveau, textes et tableaux compris", () => {
  const entries = dictEntries("<</Type /Page/Title (a \\) /Faux >>)/R<</Font<</F1 2 0 R>>>>/Box[0 0 1 2]/S/D>>");
  expect(entries.map((e) => [e.key, e.value])).toEqual([
    ["Type", "/Page"],
    ["Title", "(a \\) /Faux >>)"],
    ["R", "<</Font<</F1 2 0 R>>>>"],
    ["Box", "[0 0 1 2]"],
    ["S", "/D"],
  ]);
  expect(dictEntries("[1 2]")).toEqual([]);
  expect(dictEntries("<</A (jamais fermé")).toEqual([]);
});

it("pages sans leur liste : retrouvées dans l'ordre du fichier, dessin coupé refermé", async () => {
  const cut = Buffer.concat([
    pdf(page(9, "/N 1"), page(9, "/N 2")),
    Buffer.from("3 0 obj\n<</Length 90>>\nstream\nBT"),
  ]);
  const r = (await rescued(cut))!;
  expect(r.pages).toBe(2);
  expect(r.text).toMatch(/^\nendstream\nendobj\n/);
  expect(r.text).toContain("/Count 2/Kids[1 0 R\n2 0 R]");
  expect(await parMorceaux(damagedPages(cut))).toEqual({ pages: [], of: 2, missing: 0 });
});

it("liste encore là : son ordre, son héritage, et pas de page retirée autrefois", async () => {
  const r = (await rescued(
    pdf(page(4), page(4, "/Rotate 0"), page(4), "<</Type/Pages/Rotate 90/MediaBox[0 0 9 9]/Kids[3 0 R 1 0 R 8 0 R]>>"),
  ))!;
  expect(r.text).toContain("/Kids[3 0 R\n1 0 R]");
  // Écrit une fois, cité par les deux pages qui en héritent (la page 2, retirée, garde le sien).
  expect(r.text).toContain("7 0 obj\n90\nendobj");
  expect(r.text.match(/\/Rotate 7 0 R/g)).toHaveLength(2);
});

it("listes qui se citent l'une l'autre : le travail finit", async () => {
  const loop = pdf("<</Type/Pages/Kids[2 0 R 3 0 R]>>", "<</Type/Pages/Kids[1 0 R]>>", page(1));
  expect((await rescued(loop))!.pages).toBe(1);
});

it("rien à retrouver, ou fichier chiffré", async () => {
  expect(await rescued(pdf("<</Type/Font>>"))).toBeNull();
  expect(await rescued(pdf(page(2), "<</Encrypt 3 0 R>>"))).toBeNull();
  expect(await parMorceaux(damagedPages(pdf("<</Encrypt 3 0 R>>")))).toBeNull();
});

const grouped = (places: string, first: number, body: string, more = "") =>
  pdf(`<</Type/ObjStm/First ${first}${more}>>\nstream\n${places.padEnd(first)}${body}\nendstream`);

it("groupe d'objets mal rangé : chaque objet est retrouvé, chaque signe lu une fois", async () => {
  const [a, b] = [page(9, "/N 1"), page(9, "/N 2")];
  const r = (await rescued(grouped(`21 ${a.length} 20 0 22 -5`, 60, a + b)))!;
  expect(r.pages).toBe(2);
  expect(r.text).toContain("/N 1");

  const places = Array.from({ length: 20_000 }, (_, i) => `${i + 10} ${i % 2 ? 0 : 1_000_000}`).join(" ");
  const start = performance.now();
  expect(await rescued(grouped(places, places.length + 1, page(9).padEnd(1_000_010)))).toMatchObject({ pages: 1 });
  expect(performance.now() - start).toBeLessThan(1500);
});

it("table d'un groupe trop grande, ou groupe illisible : laissé de côté", async () => {
  expect(await rescued(grouped("20 0", 2_000_000, page(9)))).toBeNull();
  expect(await rescued(grouped("20 0", 10, page(9), "/Filter/FlateDecode"))).toBeNull();
});

it("contenu manquant ou illisible : la page est nommée, ses voisines non", async () => {
  const bytes = pdf(
    "<</Type/Pages/Kids[2 0 R 3 0 R 4 0 R 9 0 R]>>",
    page(1, "/Contents 5 0 R"),
    page(1, "/Contents 6 0 R/Annots[<</Dest[9 0 R]/P 2 0 R>>]"),
    page(1, "/Resources<</XObject<</I 7 0 R>>>>"),
    "<</Filter/FlateDecode>>\nstream\npas compressé\nendstream",
    "<<>>\nstream\nBT ET\nendstream",
  );
  expect(await parMorceaux(damagedPages(bytes))).toEqual({ pages: [1, 3], of: 3, missing: 1 });
});
