/** Planning imprimé pour un mur (tour 254) : écrit grand quand l'équipe est petite, jamais coupé, équipe redite page 2. */
import { expect, it } from "vitest";
import { getDocumentProxy } from "unpdf";
import { renderPlanningPdf } from "@/lib/team/planning-pdf";

const equipe = (n: number, texte = "10:00-15:00") => ({
  establishment: "Bistrot fictif",
  title: "Planning de la semaine du 11/01 au 17/01/2027",
  dayLabels: ["lun. 11/01", "mar. 12/01", "mer. 13/01", "jeu. 14/01", "ven. 15/01", "sam. 16/01", "dim. 17/01"],
  teams: [
    {
      name: "Salle",
      color: "#0ea5e9",
      rows: Array.from({ length: n }, (_, i) => ({
        name: `Salarié ${i}`,
        hours: "35h / 35h",
        cells: Array.from({ length: 7 }, () => [{ text: texte, color: "#0ea5e9" }]),
      })),
    },
  ],
  status: "Publié",
  generatedAt: "",
});
async function lire(p: ReturnType<typeof equipe>) {
  const doc = await getDocumentProxy(await renderPlanningPdf(p));
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    pages.push(items.flatMap((x) => ("str" in x && x.str.trim() ? [{ t: x.str, h: x.height }] : [])));
  }
  return pages;
}
const taille = (pages: Awaited<ReturnType<typeof lire>>, t: string) => pages.flat().find((x) => x.t === t)?.h ?? 0;

it("petite équipe : une page, texte agrandi ; grande équipe : taille d'avant, sur plusieurs pages", async () => {
  const petite = await lire(equipe(8));
  expect(petite).toHaveLength(1);
  expect(taille(petite, "10:00-15:00")).toBeGreaterThan(11);
  const grande = await lire(equipe(40));
  expect(grande.length).toBeGreaterThan(1);
  expect(taille(grande, "10:00-15:00")).toBe(7);
  expect(grande[1]!.map((x) => x.t)).toContain("Salle · suite");
});

it("un horaire long limite l'agrandissement au lieu d'être coupé", async () => {
  const long = "10:00-15:00 (p.30) Bar";
  const pages = await lire(equipe(5, long));
  expect(taille(pages, long)).toBeGreaterThan(7);
});
