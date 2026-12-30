/** Chantier 20, tour 126 : colonnes d'un tableau étalé sur plusieurs pages, chasse fixe, titres serrés. */
import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { shortDates } from "@/lib/pdf-engine/excel";
import { toRows, type PlacedWord } from "@/lib/pdf-engine/rows";
import { findRules } from "@/lib/pdf-engine/ruled";
import { alignPages, together } from "@/lib/pdf-engine/same-columns";
import { bareThousands, blocksGrid, numberStyle, pageBlocks, pageGrid } from "@/lib/pdf-engine/tables";

const word = (text: string, x0: number, y0: number, step = 5): PlacedWord => ({
  text,
  x0,
  y0,
  x1: x0 + text.length * step,
  y1: y0 + 7,
});
/** Ligne d'une police à chasse fixe : la place de chaque mot est celle de ses signes. */
const fixed = (line: string, y: number) => [...line.matchAll(/\S+/g)].map((m) => word(m[0], m.index * 5.4, y, 5.4));
const cells = (words: PlacedWord[]) => toRows(words).map((r) => r.cells.map((c) => c.text));

describe("police à chasse fixe", () => {
  it("une simple espace ne coupe ni un libellé ni un montant", () => {
    expect(
      cells([...fixed("LOYER DU MOIS DE MARS     1 200,00", 0), ...fixed("REMISE CARTES BANCAIRES     950,40", 20)]),
    ).toEqual([
      ["LOYER DU MOIS DE MARS", "1 200,00"],
      ["REMISE CARTES BANCAIRES", "950,40"],
    ]);
  });
  it("une quantité et un prix voisins ne font jamais un seul montant", () => {
    const rows = cells([...fixed("FARINE DE BLE     3 150,00", 0), ...fixed("SUCRE EN POUDRE   4  12,00", 20)]);
    expect(rows[0]).toEqual(["FARINE DE BLE", "3", "150,00"]);
  });
  it("deux dates ou heures voisines restent séparées", () => {
    expect(cells(fixed("RELEVE DES PASSAGES   29-Apr-2016 10:02", 0))[0]!.slice(1)).toEqual(["29-Apr-2016", "10:02"]);
  });
});

describe("colonne serrée contre la précédente", () => {
  it("une date alignée avec d'autres commence une case, une date citée non", () => {
    const line = (label: string, y: number) => [word(label, 0, y), word("01/03", 100, y)];
    const rows = cells([
      ...line("COURT", 0),
      ...line("ASSEZ COURT", 20),
      ...line("UN LIBELLE BIEN LONG", 40),
      word("CB", 0, 60),
      word("12/03", 13, 60),
    ]);
    expect(rows[2]).toEqual(["UN LIBELLE BIEN LONG", "01/03"]);
    expect(rows[3]).toEqual(["CB 12/03"]);
  });
});

describe("mêmes colonnes d'une page à l'autre", () => {
  it("colonnes réunies, sauf si deux d'un côté n'en font qu'une de l'autre", () => {
    expect(
      together(
        [
          [0, 10],
          [20, 30],
        ],
        [
          [0, 8],
          [40, 50],
        ],
      ),
    ).toEqual([
      [0, 10],
      [20, 30],
      [40, 50],
    ]);
    expect(
      together(
        [
          [0, 10],
          [20, 30],
        ],
        [[5, 25]],
      ),
    ).toBeNull();
  });
  it("la page sans crédit laisse sa colonne vide ; un texte sans rapport ne bouge pas", async () => {
    const page = (credit: boolean) =>
      [0, 14, 28].flatMap((y) => [
        word("0103", 0, y),
        word("LIBELLE", 60, y),
        word("12,00", 200, y),
        ...(credit ? [word("15,00", 260, y)] : []),
        word("99,00", 320, y),
      ]);
    const pages = [
      pageBlocks(page(true)),
      pageBlocks(page(false)),
      pageBlocks([word("Nom", 10, 0), word("Fonction", 90, 0), word("Paul", 10, 14), word("Chef", 90, 14)]),
    ];
    await parMorceaux(alignPages(pages));
    expect(blocksGrid(pages[1]!).grid[0]).toEqual(["0103", "LIBELLE", "12,00", "", "99,00"]);
    expect(blocksGrid(pages[2]!).grid[0]).toEqual(["Nom", "Fonction"]);
  });
});

describe("titres trop serrés", () => {
  it("coupés là où passent deux colonnes", () => {
    const body = [14, 28, 42].flatMap((y) => [
      word("PRIME", 0, y),
      word("12,00", 100, y),
      word("30,00", 140, y),
      word("4,50", 185, y),
    ]);
    const title = [
      word("Rubrique", 0, 0),
      word("Base", 105, 0),
      word("Retenue", 134, 0),
      word("Taux", 172, 0),
      word("patr.", 194, 0),
    ];
    expect(pageGrid([...title, ...body]).grid[0]).toEqual(["Rubrique", "Base", "Retenue", "Taux patr."]);
  });
});

describe("points des milliers et dates courtes", () => {
  it("« 8.202 » se lit huit mille deux cent deux, jamais un numéro à plusieurs points", () => {
    expect(bareThousands("8.202")).toBe("8202");
    expect(bareThousands("27.083.460")).toBe("27.083.460");
    expect(bareThousands("0.250")).toBe("0.250");
  });
  it("seulement si le document écrit ses montants ainsi", async () => {
    expect((await parMorceaux(numberStyle(["16.862,77", "8.202"]))).dots).toBe(true);
    expect((await parMorceaux(numberStyle(["16.862,77", "8.2"]))).dots).toBe(false);
    expect((await parMorceaux(numberStyle(["8.202", "12,50"]))).dots).toBe(false);
  });
  it("une colonne de dates sans année n'est pas une colonne de nombres", async () => {
    expect([
      ...(await parMorceaux(
        shortDates([
          ["09.03", "10.50"],
          ["10.03", "12.99"],
        ]),
      )),
    ]).toEqual([0]);
  });
});

describe("traits d'un tableau aux lignes serrées", () => {
  it("les hauts de lettres ne déplacent pas le trait qu'ils touchent presque", () => {
    const [width, height] = [300, 120];
    const data = new Uint8Array(width * height).fill(255);
    const dash = (y: number, from: number, to: number) => data.fill(0, y * width + from, y * width + to);
    dash(50, 10, 290);
    // Barres de lettres, de plus en plus bas, à des endroits différents.
    for (let i = 0; i < 9; i++) dash(53 + i, 20 + i * 28, 40 + i * 28);
    const { across } = findRules({ width, height, per: 1, data }, 10);
    const line = across.find((r) => r.to - r.from > 0.8)!;
    expect(line.at * height).toBeGreaterThan(48.5);
    expect(line.at * height).toBeLessThan(51.5);
  });
});
