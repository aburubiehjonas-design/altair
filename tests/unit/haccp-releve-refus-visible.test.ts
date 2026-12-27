import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

const form = readFileSync("src/app/(app)/haccp/round-form.tsx", "utf8");

/** Tour 63 : écran bas, le motif du refus était au bout de la liste, loin de la carte où l'écran remontait. */
describe("relevés : une température refusée est expliquée sur sa carte", () => {
  it("chaque refus qui ramène à une carte nomme l'équipement fautif", () => {
    const retours = form.match(/\?\.scrollIntoView\(\{ block: "center" \}\);/g) ?? [];
    const fautifs = form.match(/fautif: \w+\.equipmentId/g) ?? [];
    expect(retours.length).toBe(2);
    expect(fautifs.length).toBe(retours.length);
  });

  it("le motif paraît sur la carte dès que la barre du bas n'est plus collée, à la même hauteur d'écran", () => {
    const hauteur = /\[@media\(max-height:(\d+)px\)\]:static/.exec(form)?.[1];
    expect(hauteur).toBeTruthy();
    expect(form).toContain(`[@media(max-height:${hauteur}px)]:block"\n          data-round-faute`);
    expect(form).toContain("faute={s.fautif === r.id ? s.message : null}");
  });
});

/** Tour 64 : la même chose pour une photo de nettoyage illisible, prise téléphone couché. */
describe("nettoyage : une photo refusée est expliquée sous son poste", () => {
  const nettoyage = lirePage("src/app/(app)/haccp/nettoyage/cleaning-form.tsx");
  it("le motif suit le poste photographié, à la hauteur où la barre du bas n'est plus collée", () => {
    const hauteur = /\[@media\(max-height:(\d+)px\)\]:static/.exec(nettoyage)?.[1];
    expect(hauteur).toBeTruthy();
    expect(nettoyage).toMatch(/setPhotoDe\(id\);\s*setPhotoMsg\(/);
    expect(nettoyage).toContain("photoRefused={photoDe === t.id ? photoMsg : null}");
    expect(nettoyage).toMatch(
      new RegExp(String.raw`\[@media\(max-height:${hauteur}px\)\]:block"\s+data-photo-refusee`),
    );
  });
});
