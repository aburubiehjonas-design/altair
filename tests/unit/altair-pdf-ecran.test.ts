import { describe, expect, it } from "vitest";
import { leavingLink } from "@/app/(app)/altair-pdf/leaving";
import { chosenPages, togglePage, writePages } from "@/app/(app)/altair-pdf/page-choice";
import { wrongFile } from "@/app/(app)/altair-pdf/wrong-file";
import { TOOLS } from "@/lib/pdf-engine/catalog";
import { parsePageRanges } from "@/lib/pdf-engine/parse";

describe("pages choisies en touchant leurs vignettes", () => {
  it("écrit des plages courtes, et les relit", () => {
    expect(writePages([1, 2, 3, 5, 7, 8])).toBe("1-3, 5, 7, 8");
    expect(parsePageRanges("1-3, 5, 7, 8", 9)).toEqual({ pages: [1, 2, 3, 5, 7, 8] });
  });

  it("ajoute une page à sa place, puis la retire", () => {
    expect(togglePage("", 4, 9)).toBe("4");
    expect(togglePage("1, 5", 3, 9)).toBe("1, 3, 5");
    expect(togglePage("1-5", 3, 9)).toBe("1, 2, 4, 5");
    expect(togglePage("4", 4, 9)).toBe("");
  });

  it("garde un ordre écrit à la main, et comprend « paires » ou « 8-fin »", () => {
    expect(togglePage("5, 1-3", 9, 9)).toBe("5, 1-3, 9");
    expect(chosenPages("paires", 6)).toEqual([2, 4, 6]);
    expect(togglePage("8-fin", 9, 10)).toBe("8, 10");
  });

  it("ne montre aucune page choisie quand le champ est vide ou en cours de frappe", () => {
    expect(chosenPages("", 9)).toEqual([]);
    expect(chosenPages("3-x", 9)).toEqual([]);
  });
});

describe("fichier du mauvais type", () => {
  const tool = (id: string) => TOOLS.find((t) => t.id === id)!;
  it("est dit dès le choix, avec l'outil à prendre", () => {
    expect(wrongFile("carte.docx", tool("fusionner"))).toContain("« Word, Excel, PowerPoint en PDF »");
    expect(wrongFile("photo.JPG", tool("fusionner"))).toContain("« Images en PDF »");
    expect(wrongFile("a.pdf", tool("office-vers-pdf"))).toContain("Word, Excel ou PowerPoint");
    expect(wrongFile("film.mp4", tool("ocr-texte"))).toContain("un PDF ou une image");
  });

  it("n'écarte ni le bon type, ni un nom sans extension connue", () => {
    for (const [id, name] of [
      ["fusionner", "A.PDF"],
      ["fusionner", "facture"],
      ["fusionner", "facture.2026"],
      ["images-vers-pdf", "IMG_1.HEIC"],
      ["ocr-texte", "ticket.tiff"],
      ["office-vers-pdf", "prix.csv"],
    ] as const)
      expect(wrongFile(name, tool(id)), name).toBeNull();
  });

  it("cite des outils qui existent", () => {
    const labels = TOOLS.map((t) => t.label);
    expect(labels).toEqual(expect.arrayContaining(["Images en PDF", "Word, Excel, PowerPoint en PDF"]));
  });
});

describe("lien suivi pendant un travail en cours", () => {
  const here = "https://exemple.test/altair-pdf?outil=modifier";
  const plain = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  const link = (href: string, more = {}) => ({ href, target: "", download: false, ...more });
  it("n'est retenu que s'il fait quitter la page", () => {
    expect(leavingLink(link("/planning?vue=jour#a"), plain, here)).toBe("/planning?vue=jour#a");
    expect(leavingLink(link("/altair-pdf"), plain, here)).toBe("/altair-pdf");
    expect(leavingLink(link("/altair-pdf?outil=modifier#haut"), plain, here)).toBeNull();
    expect(leavingLink(link("/altair-pdf/resultat?t=1&i=0"), plain, here)).toBeNull();
    expect(leavingLink(link("/planning", { target: "_blank" }), plain, here)).toBeNull();
    expect(leavingLink(link("/planning", { download: true }), plain, here)).toBeNull();
    expect(leavingLink(link("/planning"), { ...plain, ctrlKey: true }, here)).toBeNull();
  });
});
