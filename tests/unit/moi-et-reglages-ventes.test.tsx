import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MonContrat } from "@/app/mon-planning/moi/fiche-contrat";
import { Correspondances } from "@/app/(app)/ventes/reglages/correspondances";

vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => null }));
vi.mock("@/app/mon-planning/espace-actions", () => ({}));
vi.mock("@/app/(app)/ventes/reglages/actions", () => ({}));

const texte = (n: React.ReactElement) =>
  renderToStaticMarkup(n)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("Mon espace › Moi : ancienneté (C12-159)", () => {
  type P = Parameters<typeof MonContrat>[0]["p"];
  const profil = (hiredOn: string) =>
    ({
      hiredOn,
      current: {
        kind: "cdi",
        position: "Serveur",
        level: "II",
        step: "1",
        category: "employe",
        startDate: "2026-11-01",
      },
      contracts: [],
    }) as unknown as P;
  it("part de l'embauche quand un avenant est en cours, et date l'avenant", () => {
    const t = texte(<MonContrat p={profil("2023-05-02")} />);
    expect(t).toContain("Depuis le 02/05/2023");
    expect(t).toContain("Dernier avenant le 01/11/2026");
  });
  it("ne parle pas d'avenant sans avenant", () => {
    const t = texte(<MonContrat p={profil("2026-11-01")} />);
    expect(t).toContain("Depuis le 01/11/2026");
    expect(t).not.toContain("avenant");
  });
});

describe("Réglages des ventes : libellés non classés (C12-160)", () => {
  const liste = (n: number, nom: string) => Array.from({ length: n }, (_, i) => `${nom}${i + 1}`);
  const rendu = (categories: number, products: number) =>
    texte(
      <Correspondances
        families={[]}
        rules={[]}
        canFamilies={false}
        unmapped={{ categories: liste(categories, "Cat"), products: liste(products, "Prod") }}
      />,
    );
  it("dit combien il en reste quand la liste est coupée, catégories comprises", () => {
    expect(rendu(34, 31)).toMatch(/Cat30 et 4 autres\. Produits : Prod1,.* Prod30 et 1 autre\./);
  });
  it("n'ajoute rien à une liste entière", () => {
    expect(rendu(30, 0)).toMatch(/Cat30\. /);
  });
});
