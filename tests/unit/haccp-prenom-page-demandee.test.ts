import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const entetes = vi.hoisted(() => ({ valeur: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => entetes.valeur, cookies: async () => new Map() }));

import { requestPathAndSearch } from "@/lib/auth/session";
import { PATH_HEADER, PATH_SIG_HEADER, SEARCH_HEADER, signPath } from "@/lib/auth/trusted-path";

/** Tour 60 : le prénom touché avant le chargement du JavaScript ramène à la page demandée, paramètres compris. */
describe("prénom choisi sur la tablette HACCP : retour à la page demandée", () => {
  beforeEach(() => {
    entetes.valeur = new Headers({
      [PATH_HEADER]: "/haccp/tracabilite/lot",
      [PATH_SIG_HEADER]: signPath("/haccp/tracabilite/lot", "n1"),
      "x-nonce": "n1",
    });
  });

  it("garde le lot cherché", async () => {
    entetes.valeur.set(SEARCH_HEADER, "?q=L261224-02");
    expect(await requestPathAndSearch()).toBe("/haccp/tracabilite/lot?q=L261224-02");
  });

  it("sans paramètre, la page seule", async () => {
    expect(await requestPathAndSearch()).toBe("/haccp/tracabilite/lot");
  });

  it("l'écran « Qui êtes-vous ? » reçoit la page avec ses paramètres", () => {
    const page = readFileSync("src/app/(app)/cadre-tablette.tsx", "utf8");
    expect(page).toContain("const back = await requestPathAndSearch();");
    expect(page).toMatch(/<HaccpWhoGate[^>]*back=\{back\}/);
  });
});
