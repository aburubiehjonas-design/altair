import { describe, expect, it } from "vitest";
import {
  chunkCount,
  frSize,
  guessKind,
  isFileKind,
  keptFileName,
  kindLabel,
  searchKey,
  titleFromFileName,
  CHUNK_BYTES,
  MAX_FILE_BYTES,
} from "@/lib/fichiers/rules";

describe("Mes fichiers : règles", () => {
  it("titre tiré du nom du fichier, type deviné d'après le nom", () => {
    expect(titleFromFileName("carte-ete_2026.pdf")).toBe("carte ete 2026");
    expect(titleFromFileName(".pdf")).toBe("Fichier");
    expect(guessKind("Menu du jour.pdf", "autre")).toBe("menu");
    expect(guessKind("affiche-brunch.png", "autre")).toBe("affiche");
    expect(guessKind("Soirée match PSG.jpg", "autre")).toBe("evenement");
    expect(guessKind("logo.png", "autre")).toBe("autre");
  });
  it("nom très long : l'extension reste ; tiret bas : le type est reconnu (appli MARKETING, tour 41)", () => {
    const long = `${"Carte d'été ".repeat(20)}.pdf`;
    expect(keptFileName(long)).toHaveLength(160);
    expect(keptFileName(long).endsWith(".pdf")).toBe(true);
    expect(keptFileName("menu.pdf")).toBe("menu.pdf");
    expect(keptFileName("x".repeat(200))).toHaveLength(160);
    // Un émoji n'est jamais coupé en deux.
    expect(encodeURIComponent(keptFileName(`${"x".repeat(155)}🍽️.pdf`))).toBeTruthy();
    expect(encodeURIComponent(titleFromFileName(`${"x".repeat(119)}🍽.pdf`))).toBeTruthy();
    expect(guessKind("soleil_menu_ete.pdf", "autre")).toBe("menu");
    expect(guessKind("mon_affiche.png", "autre")).toBe("affiche");
  });
  it("types, libellés, recherche sans accents", () => {
    expect(isFileKind("menu")).toBe(true);
    expect(isFileKind("carte")).toBe(false);
    expect(kindLabel("evenement")).toBe("Événement");
    expect(searchKey(" Soirée ")).toBe("soiree");
  });
  it("tailles et morceaux d'envoi", () => {
    expect(frSize(340 * 1024)).toBe("340 Ko");
    expect(frSize(Math.round(6.8 * 1024 * 1024))).toBe("6,8 Mo");
    expect(frSize(2 * 1024 * 1024)).toBe("2 Mo");
    expect(chunkCount(1)).toBe(1);
    expect(chunkCount(CHUNK_BYTES + 1)).toBe(2);
    expect(chunkCount(MAX_FILE_BYTES)).toBe(9);
  });
});
