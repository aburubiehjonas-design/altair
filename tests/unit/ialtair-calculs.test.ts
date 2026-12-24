/** La question courte d'un calcul doit se relire à l'identique : c'est elle qui suit la conversation. */
import { describe, expect, it } from "vitest";
import {
  calculDemande,
  phraseDuCalcul,
  relireEcart,
  relireRaccourci,
  suiteDuCalcul,
  type Calcul,
} from "@/lib/ialtair/calculs";
import { lirePeriode } from "@/lib/ialtair/periode";

const JEUDI = "2026-12-24";
const annee = lirePeriode("cette annee", JEUDI);
const six = lirePeriode("6 derniers mois", JEUDI);

const CALCULS: Calcul[] = [
  { genre: "jours", seuil: "9000", dessus: true, couverts: false },
  { genre: "jours", seuil: "1500.5", dessus: false, couverts: false },
  { genre: "jours", seuil: "200", dessus: true, couverts: true },
  { genre: "semaines", mesure: "ca" },
  { genre: "semaines", mesure: "couverts" },
  { genre: "semaines", mesure: "ticket" },
  { genre: "semaines", mesure: "achats" },
  { genre: "mois" },
  { genre: "mois", seuil: "200000", dessus: false },
  { genre: "postes", sujet: "personnel" },
  { genre: "postes", sujet: "matiere" },
  { genre: "postes", sujet: "marge" },
  { genre: "sauf", rangs: [6], dit: "dimanches" },
  { genre: "sauf", rangs: [5, 6], dit: "week-ends" },
  { genre: "part_jours", rangs: [5], dit: "le samedi" },
  { genre: "part_jours", rangs: [5, 6], dit: "le week-end" },
  { genre: "mediane" },
  { genre: "trimestres" },
  { genre: "duree", cible: "50000" },
  { genre: "financer", montant: "2500", salaire: true },
  { genre: "financer", montant: "800", salaire: false },
  { genre: "ticket_pour", cible: "10000" },
  { genre: "couverts_a", ticket: "30", cible: "9000" },
  { genre: "plafond", sujet: "personnel", pct: "32.5" },
  { genre: "plafond", sujet: "matiere", pct: "30" },
  { genre: "familles", parClient: true, alcool: false },
  { genre: "familles", parClient: false, alcool: true },
  { genre: "familles", parClient: false, alcool: false },
  { genre: "manque", cible: "250000" },
  { genre: "gain", montant: "10000", sens: 1 },
  { genre: "gain", montant: "5000", sens: -1 },
  { genre: "achats_par_mois" },
];

describe("calculs", () => {
  it.each(CALCULS.map((c) => [phraseDuCalcul(c), c] as const))("« %s » se relit à l'identique", (phrase, c) => {
    expect(calculDemande(phrase, JEUDI, six)).toEqual(c);
    // « Et en octobre ? » : la question courte suit les mots de la nouvelle question.
    if (c.genre !== "mois" && c.genre !== "postes")
      expect(calculDemande(`et en octobre ${phrase}`, JEUDI, annee)).toEqual(c);
  });

  it.each([
    ["et pour 220000", { genre: "manque", cible: "250000" }, { genre: "manque", cible: "220000" }],
    ["et avec 5k de moins", { genre: "gain", montant: "10000", sens: 1 }, { genre: "gain", montant: "5000", sens: -1 }],
    [
      "et du dimanche",
      { genre: "part_jours", rangs: [5], dit: "le samedi" },
      { genre: "part_jours", rangs: [6], dit: "le dimanche" },
    ],
    ["et la marge", { genre: "postes", sujet: "personnel" }, { genre: "postes", sujet: "marge" }],
    ["et les couverts", { genre: "semaines", mesure: "ca" }, { genre: "semaines", mesure: "couverts" }],
    ["et 2025", { genre: "manque", cible: "250000" }, null],
    ["et hier", { genre: "manque", cible: "250000" }, null],
  ] as [string, Calcul, Calcul | null][])("suite « %s »", (texte, avant, attendu) =>
    expect(suiteDuCalcul(texte, avant)).toEqual(attendu),
  );

  it.each([
    "le ca de novembre",
    "ca par jour en novembre",
    "combien de jours de conges il reste a camille",
    "quels jours camille travaille moins de 5 heures",
    "combien de clients par jour en moyenne",
    "table de plus de 6 personnes samedi",
    "prix du vin",
    "stock de boissons",
    "commander des boissons",
  ])("« %s » n'est pas un calcul", (q) => expect(calculDemande(q, JEUDI)).toBeNull());

  it("met la période la plus récente devant", () => {
    expect(relireEcart("difference de ca entre octobre et novembre", JEUDI)).toBe(
      "difference de ca novembre par rapport a octobre",
    );
    expect(relireEcart("ca entre octobre et novembre", JEUDI)).toBe("ca entre octobre et novembre");
  });

  it("relit les raccourcis du téléphone", () => {
    expect(relireRaccourci("ca desserts novembre")).toBe("ca des desserts novembre");
    expect(relireRaccourci("ca novembre")).toBe("ca novembre");
  });
});
