import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (o) => ({ ...(await o<object>()), useRouter: () => ({ refresh: () => {} }) }));

import { CarteFamilles } from "@/app/(app)/ventes/reglages/familles";

/** Un réglage commun à plusieurs restaurants le dit sur la page d'un seul (C07-199, C07-200). */
describe("réglages communs", () => {
  it("familles de vente : communes à tous les restaurants, rien à dire quand il n'y en a qu'un", () => {
    const page = (several: boolean) =>
      renderToStaticMarkup(<CarteFamilles families={[]} canFamilies={false} several={several} />);
    expect(page(true)).toContain("Communes à tous vos restaurants");
    expect(page(false)).not.toContain("Communes");
    expect(page(false)).toContain("Elles rangent vos produits");
  });
  it("signature de l'employeur : celle de la société, avec le nombre de ses restaurants", () => {
    const code = readFileSync("src/app/(app)/administration/etablissements/[id]/page.tsx", "utf8");
    expect(code).not.toContain("documents RH de l'établissement");
    expect(code).toContain("documents RH de la société ${employer.companyName}${forAll}");
  });
});
