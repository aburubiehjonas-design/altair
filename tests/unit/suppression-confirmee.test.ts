import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Appli Commande, tour 32 : « Supprimer ce brouillon » effaçait un comptage entier au premier appui. */
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".tsx"))
    .map((f) => path.join(f.parentPath, f.name));

describe("suppression sans retour", () => {
  it("aucun formulaire ne supprime sans demander : AskForm ou la confirmation d'ActionForm", () => {
    // Un formulaire caché derrière « Supprimer » (<details>, puis « Confirmer ») demande déjà deux gestes.
    const oneTap = (source: string) =>
      [...source.matchAll(/<form\b[^>]*action=\{(delete|remove)\w*Action\}/g)].some(
        (m) => !source.slice(Math.max(0, m.index - 250), m.index).includes("</summary>"),
      );
    const direct = ["src/app", "src/components"].flatMap(files).filter((f) => oneTap(readFileSync(f, "utf8")));
    expect(direct).toEqual([]);
  });
});
