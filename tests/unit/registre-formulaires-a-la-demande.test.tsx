import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(
  () => () => new Proxy({}, { get: (_, k) => (k === "then" ? undefined : async () => ({})), has: () => true }),
);
vi.mock("@/app/(app)/administratif/securite/actions", fake);
vi.mock("@/app/(app)/rh/duerp/actions", fake);
const { AccidentCorrect, AccidentFields, CancelRow, DeviceEdit, EntryCorrect, PeopleProvider } =
  await import("@/app/(app)/administratif/securite/row-forms");
const { RiskAdd, RiskEdit } = await import("@/app/(app)/rh/duerp/risk-forms");

const today = "2026-12-24";
type P<T extends (p: never) => unknown> = Parameters<T>[0];

/** C06-114 et C06-115 : une ligne jamais ouverte n'écrit pas son formulaire dans la page. */
describe("registre de sécurité et DUERP : formulaires préparés à l'ouverture", () => {
  it("montre les titres sans aucun formulaire", () => {
    const html = renderToStaticMarkup(
      <>
        <EntryCorrect
          e={{ id: "e1", title: "Extincteurs", performedOn: "2026-12-01" } as P<typeof EntryCorrect>["e"]}
          today={today}
        />
        <AccidentCorrect a={{ id: "a1", recordNo: 7 } as P<typeof AccidentCorrect>["a"]} today={today} />
        <DeviceEdit d={{ id: "d1", kind: "extincteur", location: "Bar" } as P<typeof DeviceEdit>["d"]} today={today} />
        <CancelRow id="e1" of="entry" name="Extincteurs, 01/12/2026" />
        <RiskEdit r={{ id: "r1", situation: "Sol glissant" } as P<typeof RiskEdit>["r"]} unitId="u1" />
        <RiskAdd unitId="u1" unit="Cuisine" />
      </>,
    );
    for (const t of ["Corriger", "Modifier ou retirer", "Annuler", "Évaluer ou modifier", "Ajouter un risque"])
      expect(html).toContain(t);
    // Chaque bouton nomme sa ligne pour le lecteur d'écran (C06-172).
    for (const t of [
      "Corriger : Extincteurs, 01/12/2026",
      "Corriger : accident n° 7",
      "Annuler : Extincteurs, 01/12/2026",
      "Évaluer ou modifier : Sol glissant",
      "Ajouter un risque : Cuisine",
    ])
      expect(html).toContain(`aria-label="${t}"`);
    expect(html).toMatch(/aria-label="Modifier ou retirer : [^"]*, Bar"/);
    expect(html).not.toMatch(/<form|<input|<select|<textarea/);
  });

  it("garde le salarié parti dans la correction de son accident", () => {
    const a = { id: "a1", employeeId: "parti", personName: "Personne partie" } as P<typeof AccidentCorrect>["a"];
    const html = renderToStaticMarkup(
      <PeopleProvider people={[{ id: "la", name: "Personne présente" }]}>
        <AccidentFields a={a} today={today} />
      </PeopleProvider>,
    );
    expect(html).toMatch(/<option value="parti" selected="">Personne partie/);
    expect(html).toContain("Personne présente");
  });

  // Un composant serveur qui remplirait le volet enverrait quand même le formulaire avec la page.
  it.each(["administratif/securite/row-forms.tsx", "rh/duerp/risk-forms.tsx"])("%s reste un composant client", (f) => {
    expect(readFileSync(`src/app/(app)/${f}`, "utf8")).toMatch(/^"use client";/);
  });
});
