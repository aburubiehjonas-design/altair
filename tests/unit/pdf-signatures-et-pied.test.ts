import { describe, expect, it } from "vitest";
import { getDocumentProxy } from "unpdf";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { testPng } from "../fixtures/png";

type Mot = { page: number; texte: string; x: number; y: number; fin: number };
async function mots(bytes: Uint8Array): Promise<Mot[]> {
  const pdf = await getDocumentProxy(bytes);
  const out: Mot[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    const { items } = await (await pdf.getPage(page)).getTextContent();
    for (const i of items)
      if ("str" in i && i.str.trim())
        out.push({ page, texte: i.str, x: i.transform[4], y: i.transform[5], fin: i.transform[4] + i.width });
  }
  return out;
}

const SIX = [
  "Pour la Société",
  "Madame Anne-Sophie de la Rochefoucauld-Montbel",
  "Agissant en qualité de présidente et directrice générale déléguée",
  "et ayant tous pouvoirs à cet effet",
  "",
  "Signature et cachet de l'employeur :",
];
const PIED = 40;

describe("bloc de signatures en bas de page (C12-154)", () => {
  it(
    "garde la date de signature et le tampon au-dessus du pied de page, où que tombe le bloc",
    { timeout: 60_000 },
    async () => {
      const png = testPng(300, 100);
      const cas: Partial<Extract<Block, { kind: "signatures" }>>[] = [
        { leftImage: png, leftCaption: "Signé le 26/12/2026 à 10:00" },
        { leftStamp: { bytes: png, mime: "image/png" } },
        {},
      ];
      for (const extra of cas)
        for (let haut = 440; haut <= 620; haut += 9) {
          const blocs: Block[] = [
            { kind: "space", size: haut },
            { kind: "signatures", left: SIX, right: ["Le Salarié", "Jean Test"], ...extra },
          ];
          const m = await mots(await renderPdf(blocs, { title: "t", author: "a", footer: "Pied", initials: "A.R." }));
          const bloc = m.filter((x) => !x.texte.startsWith("Pied") && !x.texte.startsWith("Paraphes"));
          expect(new Set(bloc.map((x) => x.page)).size, `bloc coupé en deux à ${haut}`).toBe(1);
          const cachet = bloc.find((x) => x.texte.startsWith("Signature et cachet"))!;
          const reste = extra.leftCaption ? Math.min(...bloc.map((x) => x.y)) : cachet.y - (extra.leftStamp ? 70 : 40);
          expect(reste, `${Object.keys(extra).join() || "à signer"} à ${haut}`).toBeGreaterThan(PIED);
        }
    },
  );
});

describe("pied de page très long (C12-155)", () => {
  it("raccourcit le texte et garde le numéro de page sur le papier", async () => {
    const footer = `${"Société d'exploitation du Grand Restaurant des Halles et du Marché ".repeat(3)}· Certificat de travail`;
    const blocs: Block[] = [{ kind: "para", text: "ligne\n".repeat(700) }];
    const m = (await mots(await renderPdf(blocs, { title: "t", author: "a", footer }))).filter((x) => x.y < PIED);
    expect(m.length).toBeGreaterThan(10);
    m.forEach((x, i) => {
      expect(x.texte.endsWith(`… · Page ${i + 1} / ${m.length}`), x.texte).toBe(true);
      expect(x.fin).toBeLessThanOrEqual(595.28 - 64 + 0.5);
    });
  });
  it("laisse un pied de page ordinaire tel quel", async () => {
    const m = await mots(await renderPdf([], { title: "t", author: "a", footer: "Le Bistrot · Registre" }));
    expect(m.map((x) => x.texte)).toEqual(["Le Bistrot · Registre · Page 1 / 1"]);
  });
});
