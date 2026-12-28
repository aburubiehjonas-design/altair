import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isAppFileRoute, isPhotoRoute } from "@/lib/pwa/app-files";

describe("photo touchée dans une application des stores (HACCP, tour 183)", () => {
  it("s'ouvre sur place, avec ou sans paramètre", () => {
    for (const h of [
      "/haccp/tracabilite/photo/1",
      "/haccp/nettoyage/photo/1",
      "/haccp/checklists/resultats/1/photo/0",
      "/haccp/receptions/1/photo",
      "/haccp/qualite/photo?id=1",
      "/idees/capture/1",
      "/haccp/personnel/signature/1",
      "/pointeuse/signature/1",
      "/maintenance/photo/1",
    ])
      expect(isPhotoRoute(h), h).toBe(true);
    for (const h of ["/haccp/tracabilite", "/haccp/tracabilite/photo", "/haccp/dossier/pdf"])
      expect(isPhotoRoute(h), h).toBe(false);
  });

  // Une page qui montre une photo par un lien « nouvel onglet » : sans l'une des deux listes, l'image prend la place de l'écran.
  it("aucun lien vers une photo ou une signature n'est oublié", () => {
    const oublies: string[] = [];
    for (const f of globSync("src/app/(app)/**/*.tsx"))
      for (const [, href] of readFileSync(f, "utf8").matchAll(
        /href=\{`(\/[^`]*\/(?:photo|signature|capture)(?:[/?][^`]*)?)`\}/g,
      )) {
        const exemple = href!.replace(/\$\{[^}]*\}/g, "1");
        if (!isPhotoRoute(exemple) && !isAppFileRoute(exemple)) oublies.push(`${f} : ${href}`);
      }
    expect(oublies).toEqual([]);
  });
});
