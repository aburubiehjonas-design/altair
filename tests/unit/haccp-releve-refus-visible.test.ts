import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { commentAlone, roundRefusal } from "@/lib/haccp/round-check";
import { lirePage } from "../lire-page";

const form = lirePage("src/app/(app)/haccp/round-form.tsx");

/** Tour 63 : écran bas, le motif du refus était au bout de la liste, loin de la carte où l'écran remontait. */
describe("relevés : une température refusée est expliquée sur sa carte", () => {
  it("chaque refus qui ramène à une carte nomme l'équipement fautif", () => {
    const rows = [{ id: "q1", name: "Frigo bar", min: "0", max: "4" }];
    const releve = (temperature: string, correctiveAction = "") =>
      roundRefusal([{ equipmentId: "q1", temperature, correctiveAction, comment: "", clientRef: "c" }], rows);
    expect(releve("999")).toMatchObject({ equipmentId: "q1", field: "t" });
    expect(releve("999")!.message).toContain("Frigo bar : « 999 » n'est pas une température possible");
    expect(releve("9", "ok")).toMatchObject({ equipmentId: "q1", field: "a" });
    expect(releve("9", "Produits jetés, technicien appelé")).toBeNull();
    expect(releve("3")).toBeNull();
    expect(form).toContain("fautif: refusal.equipmentId");
  });

  it("un commentaire sans température n'est plus perdu sans un mot (C12-268)", () => {
    const rows = [
      { id: "q1", name: "Frigo bar", min: "0", max: "4" },
      { id: "q2", name: "Vitrine", min: "0", max: "4" },
    ];
    const f = new FormData();
    f.set("t:q1", "3");
    f.set("c:q1", "RAS");
    expect(commentAlone(f, rows)).toBeNull();
    f.set("t:q2", "");
    f.set("c:q2", "Porte ouverte");
    expect(commentAlone(f, rows)).toMatchObject({ equipmentId: "q2", field: "t" });
  });

  it("le message d'un envoi gardé sans réseau ne cache pas un refus, et rien ne suit d'un restaurant à l'autre (C12-265, 266)", () => {
    expect(form).toContain('message && (status === "error" || !offline.notice)');
    expect(form).toContain("<Round key={props.establishmentId}");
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
