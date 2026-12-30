import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  formulaireDesPhotos,
  garderPhotos,
  legeresDabord,
  lirePhotos,
  photosDuFormulaire,
} from "@/lib/haccp/photos-en-attente";

/** Tour 251 : les photos prises sans réseau étaient perdues, et une liste avec photo de preuve ne pouvait pas être gardée. */
describe("photos en attente du réseau", () => {
  const image = () => new File([new Uint8Array([1, 2, 3])], "a.jpg", { type: "image/jpeg" });

  it("seules les photos prises sont gardées, puis jointes sous le même nom", () => {
    const f = new FormData();
    f.set("comment", "ras");
    f.set("p:1", image());
    f.set("p:2", new File([], ""));
    f.set("fichier", image());
    const photos = photosDuFormulaire(f);
    expect(photos.map((p) => p.champ)).toEqual(["p:1"]);
    const joint = formulaireDesPhotos(photos);
    expect([...joint.keys()]).toEqual(["p:1"]);
    expect((joint.get("p:1") as File).size).toBe(3);
  });

  it("stockage refusé : on le sait, rien ne casse", async () => {
    expect(await garderPhotos("x", [])).toBe(false);
    expect(await lirePhotos("x")).toBeNull();
  });

  it("une saisie avec photos ne retient pas les autres, dont l'ordre ne change pas", () => {
    expect(legeresDabord([{ id: 1, photos: 2 }, { id: 2 }, { id: 3 }]).map((x) => x.id)).toEqual([2, 3, 1]);
  });

  it("le nettoyage et les listes gardent leurs photos, sans réseau comme sur un envoi coupé", () => {
    const src = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");
    for (const p of ["nettoyage/cleaning-form.tsx", "checklists/fill-form.tsx", "offline-sync.tsx"])
      expect(src(p), p).toMatch(/await garderAvecPhotos\(/);
    expect(src("checklists/fill-form.tsx")).not.toContain("elle ne peut pas être gardée");
  });
});
