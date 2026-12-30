import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Un enregistrement n'attend pas un service extérieur qui n'y change rien (C10-187, C10-188) : Google Wallet, Apple et les
 * sites des fournisseurs passent après la réponse.
 */
const lire = (f: string) => readFileSync(f, "utf8");
const corps = (texte: string, nom: string) => {
  const debut = texte.indexOf(`function ${nom}(`);
  expect(debut, nom).toBeGreaterThan(-1);
  return texte.slice(debut, texte.indexOf("\n}\n", debut));
};

describe("gestes sans attente d'un service extérieur", () => {
  it("tampon, récompense et fusion : rien n'est demandé à Google ni à Apple avant la réponse", () => {
    const cartes = lire("src/lib/services/marketing/loyalty-cards.ts");
    for (const f of ["stampCard", "redeemCard"])
      expect(corps(cartes, f)).not.toMatch(/refresh(Google|Apple|Each|Card)/);
    const fusion = lire("src/lib/services/reservations/customers-doublons.ts");
    expect(corps(fusion, "mergeCustomers")).not.toMatch(/await closeGoogleCards/);
    expect(lire("src/app/carte/[code]/actions.ts")).toContain("refreshCardAfterResponse(");
    expect(corps(lire("src/app/(app)/clients/actions.ts"), "mergeCustomerAction")).toContain(
      "closeCardsAfterResponse(",
    );
  });
  it("import de fournisseurs : les logos sont cherchés après la réponse", () => {
    const geste = corps(lire("src/app/(app)/fournisseurs/actions.ts"), "importCatalogueAction");
    expect(geste).toContain("logosApresReponse(");
    expect(geste).not.toContain("fetchSupplierLogos");
    expect(lire("src/lib/web/logos-after.ts")).toMatch(/after\(/);
  });
});
