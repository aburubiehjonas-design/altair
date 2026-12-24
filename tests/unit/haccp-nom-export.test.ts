import { describe, expect, it } from "vitest";
import { getDocumentProxy } from "unpdf";
import { renderPdf } from "@/lib/documents/pdf";
import { fileScope } from "@/lib/web/csv";

const paris = { id: "a", name: "Brasserie de l'Été" };
const lyon = { id: "b", name: "Café Démo" };

describe("appli HACCP, tour 31 : nom des fichiers exportés", () => {
  it("dit de quel restaurant vient le fichier", () => {
    expect(fileScope("a", [paris, lyon])).toBe("brasserie-de-l-ete");
    expect(fileScope("b", [paris, lyon])).toBe("cafe-demo");
    expect(fileScope("all", [paris, lyon])).toBe("tous-les-restaurants");
    expect(fileScope("all", [lyon])).toBe("cafe-demo");
  });

  it("garde un nom lisible quand le restaurant n'a aucune lettre latine", () => {
    expect(fileScope("c", [{ id: "c", name: "上海" }])).toBe("restaurant");
  });
});

describe("appli HACCP, tour 31 : un nom long sans espace reste dans sa colonne du PDF", () => {
  it("coupe le mot sans perdre une lettre, la colonne voisine reste lisible", async () => {
    const nom = "Chambre_froide_positive_du_sous-sol_réserve_boissons_et_produits_laitiers";
    const pdf = await renderPdf(
      [
        {
          kind: "table",
          columns: [
            { label: "Équipement", width: 1 },
            { label: "Plage", width: 3 },
          ],
          rows: [[nom, "0 à 4 °C"]],
        },
      ],
      { title: "t", author: "a" },
    );
    const { items } = await (await (await getDocumentProxy(pdf)).getPage(1)).getTextContent();
    const mots = items.flatMap((i) =>
      "str" in i && i.str.trim() ? [{ str: i.str, x: Number(i.transform[4]), width: i.width }] : [],
    );
    const plage = mots.find((i) => i.str === "Plage")!;
    const morceaux = mots.filter((i) => nom.includes(i.str));
    expect(morceaux.length).toBeGreaterThan(1);
    expect(morceaux.map((i) => i.str).join("")).toBe(nom);
    for (const m of morceaux) expect(m.x + m.width).toBeLessThanOrEqual(plage.x);
  });
});

describe("appli HACCP, tour 31 : un gros dossier ne fige pas le serveur", () => {
  it("rend la main pendant la fabrication", async () => {
    let tours = 0;
    let fini = false;
    const compte = () => {
      tours += 1;
      if (!fini) setImmediate(compte);
    };
    const rows = Array.from({ length: 4000 }, (_, i) => [`Frigo ${i}`, "2,5 °C", "Conforme"]);
    const columns = ["Équipement", "T°", "Résultat"].map((label) => ({ label, width: 1 }));
    const pdf = renderPdf([{ kind: "table", columns, rows }], { title: "t", author: "a", footer: "Dossier" });
    setImmediate(compte);
    const octets = await pdf;
    fini = true;
    expect(octets.length).toBeGreaterThan(10_000);
    // Avant : un seul passage pour toutes les lignes, puis ceux de l'enregistrement final.
    expect(tours).toBeGreaterThan(5);
  });
});
