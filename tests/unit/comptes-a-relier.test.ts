import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, type AccessContext } from "@/lib/auth/permissions";
import { nomsComptesARelier } from "@/lib/modules/comptes-a-relier";
import { SIDES, viewFor, type PackCode } from "@/lib/modules/packs";
import { lirePage } from "../lire-page";

/** Audit 360°, C07-103 et C07-104 : Mon compte et Connexions ne promettent que ce qui existe. Données fictives. */
const personne = (permissions: readonly string[]) =>
  ({
    userId: "u",
    organizationId: "o",
    role: "direction",
    permissions: new Set(permissions),
  }) as unknown as AccessContext;
const noms = (packs: PackCode[], permissions: readonly string[] = PERMISSIONS) =>
  nomsComptesARelier(personne(permissions), viewFor(packs, SIDES));

describe("comptes à relier annoncés dans Mon compte", () => {
  it("un restaurant sans Marketing ni Finance ne se voit pas promettre Google ou Pennylane", () => {
    expect(noms(["haccp", "rh", "achats"])).toEqual(["Boîte Gmail d'envoi", "Cashpad"]);
  });

  it("aucun droit : aucune ligne, le lien disparaît", () => {
    expect(noms(["haccp", "rh", "achats"], [])).toEqual([]);
  });

  it("les deux pages lisent la même liste, et « Envoi par ALTAIR » suppose une boîte ALTAIR", () => {
    const page = readFileSync("src/app/(app)/administration/connexions/page.tsx", "utf8");
    expect(page).toContain("comptesARelier(s.ctx, view)");
    expect(page).toMatch(/await platformMail\(\)\)\s*\? \{ label: "Envoi par ALTAIR"/);
    expect(lirePage("src/app/(app)/profil/page.tsx")).toContain("nomsComptesARelier(s.ctx, view)");
  });
});
