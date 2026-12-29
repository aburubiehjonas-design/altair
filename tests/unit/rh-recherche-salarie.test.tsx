import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Variables } from "@/app/(app)/rh/fin-de-mois/fin-variables";
import { Tableau } from "@/app/(app)/rh/bande-heures/parties";
import { aReprendre } from "@/components/shell/keep-scroll";
import { parNomSimple } from "@/app/(app)/pointeuse/staff-search";

vi.mock("server-only", () => ({}));
// Équipe fictive de quinze personnes : au-delà de douze, les listes RH proposent « Chercher un salarié » (C02-312).
const noms = ["Élodie Martin", ...Array.from({ length: 14 }, (_, i) => `Fictif ${i + 1}`)];
const mois = (n: number) =>
  ({
    est: { id: "e1" },
    month: "2026-12",
    q: "e=e1&mois=2026-12",
    v: {
      sensitive: false,
      rows: noms
        .slice(0, n)
        .map((name, i) => ({ employeeId: `s${i}`, name, team: "Salle", values: { contrat: "CDI" } })),
    },
  }) as unknown as Parameters<typeof Variables>[0]["m"];
const variables = (n: number, cherche = "") => renderToStaticMarkup(<Variables m={mois(n)} cherche={cherche} />);
const lignes = (html: string) => html.match(/data-variable-row/g)?.length ?? 0;

describe("chercher un salarié dans les listes RH", () => {
  it("sans recherche tout le monde reste ; avec, sans accent ni majuscule", () => {
    const l = noms.map((name) => ({ name }));
    expect(parNomSimple(l, "")).toHaveLength(15);
    expect(parNomSimple(l, "elodie")).toEqual([{ name: "Élodie Martin" }]);
  });
  it("fin de mois : le champ n'apparaît que pour une grande équipe et rouvre la page sur la liste", () => {
    expect(variables(5)).not.toContain("Chercher un salarié");
    const tous = variables(15);
    expect(lignes(tous)).toBe(15);
    expect(tous).toContain('action="/rh/fin-de-mois#fm-vars"');
    const une = variables(15, "ELODIE");
    expect(lignes(une)).toBe(1);
    expect(une).toContain("1 sur 15");
    expect(une).toContain('href="/rh/fin-de-mois?e=e1&amp;mois=2026-12#fm-vars"');
    expect(variables(15, "personne")).toContain("Aucune ligne pour « personne »");
    // Le fichier de la comptable garde toute l'équipe.
    expect(une).toContain('href="/rh/fin-de-mois/variables?e=e1&amp;mois=2026-12"');
  });
  it("bande d'heures : corriger une personne trouvée garde la recherche", () => {
    const e = {
      id: "s1",
      name: "Élodie Martin",
      opening: 0,
      reportedOut: null,
      contractMinutes: 2100,
      balance: 120,
      projected: 120,
    };
    const html = renderToStaticMarkup(
      <Tableau
        est="e1"
        list={[e] as unknown as Parameters<typeof Tableau>[0]["list"]}
        year={2026}
        asOf="2026-12-29"
        past={false}
        canManage
        cherche="élo"
      />,
    );
    expect(html).toContain("salarie=s1&amp;action=corriger&amp;q=%C3%A9lo#panneau");
  });
  it("un filtre qui vise la liste ouvre la page sur la liste, un autre reste où l'on était", () => {
    const n = { path: "/rh/conges", y: 600, t: 1000 };
    expect(aReprendre(n, { pathname: "/rh/conges", hash: "" }, 2000)).toBe(true);
    expect(aReprendre(n, { pathname: "/rh/conges", hash: "#liste" }, 2000)).toBe(false);
    expect(aReprendre(n, { pathname: "/rh", hash: "" }, 2000)).toBe(false);
    expect(aReprendre(n, { pathname: "/rh/conges", hash: "" }, 17000)).toBe(false);
  });
});
