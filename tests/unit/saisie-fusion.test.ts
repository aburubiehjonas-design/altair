import { describe, expect, it } from "vitest";
import { casesChangees, CHAMPS_LUS, champsInchanges, champsLus, fusionner } from "@/lib/web/saisie-fusion";

const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
};

describe("Deux personnes sur la même fiche (audit 360° C07-017)", () => {
  it("reconnaît les champs non touchés, case décochée et champ absent compris", () => {
    const lu = champsLus({ nom: "Paris", tel: null, ville: "Lyon", holding: "" });
    const same = champsInchanges(form({ [CHAMPS_LUS]: lu, nom: "Paris ", tel: "01", ville: "" }));
    expect([...same].sort()).toEqual(["holding", "nom"]);
  });

  it("texte de plusieurs lignes non touché : le navigateur l'envoie avec d'autres retours à la ligne", () => {
    const f = form({ [CHAMPS_LUS]: champsLus({ t: "Merci,\nà bientôt" }), t: "Merci,\r\nà bientôt" });
    expect([...champsInchanges(f)]).toEqual(["t"]);
  });

  it("ne garde rien d'une ancienne page ou d'un contenu illisible", () => {
    for (const raw of [undefined, "", "{", "null", "[1]", '"x"'])
      expect(champsInchanges(form(raw === undefined ? { nom: "a" } : { nom: "a", [CHAMPS_LUS]: raw })).size).toBe(0);
    expect(champsInchanges(form({ nom: "1", [CHAMPS_LUS]: '{"nom":1}' })).size).toBe(0);
  });

  it("prend la valeur enregistrée pour les seuls champs non touchés", () => {
    expect(fusionner({ nom: "vieux", tel: "02" }, { nom: "neuf", tel: "01" }, new Set(["nom"]))).toEqual({
      nom: "neuf",
      tel: "02",
    });
    expect(fusionner({ tel: "vieux" }, { tel: null }, new Set(["tel"]))).toEqual({ tel: "" });
    expect(fusionner({ autre: "x" }, {}, new Set(["autre"]))).toEqual({ autre: "x" });
  });
});

describe("Liste de cases à cocher à plusieurs (appli Commande, tour 65)", () => {
  const f = (lus: Record<string, string> | null, ...coches: string[]) => {
    const d = lus ? form({ [CHAMPS_LUS]: champsLus(lus) }) : new FormData();
    for (const c of coches) d.append("plat", c);
    return d;
  };
  it("ne renvoie que les cases cochées ou décochées par la personne", () => {
    expect(casesChangees(f({ plat: "a,b" }, "a", "c"), "plat")?.sort()).toEqual(["b", "c"]);
    expect(casesChangees(f({ plat: "a,b" }, "b", "a"), "plat")).toEqual([]);
    expect(casesChangees(f({ plat: "" }), "plat")).toEqual([]);
  });
  it("page ouverte avant ce champ : null", () => {
    expect(casesChangees(f(null, "a"), "plat")).toBeNull();
    expect(casesChangees(f({ nom: "x" }, "a"), "plat")).toBeNull();
  });
});
