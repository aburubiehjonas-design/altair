/** La question courte d'un calcul doit se relire à l'identique : c'est elle qui suit la conversation. */
import { describe, expect, it } from "vitest";
import { calculDemande, phraseDuCalcul, relireEcart, suiteDuCalcul, type Calcul } from "@/lib/ialtair/calculs";
import { relireRaccourci } from "@/lib/ialtair/raccourcis";
import { lirePeriode } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";

const JEUDI = "2026-12-24";
const annee = lirePeriode("cette annee", JEUDI);
const six = lirePeriode("6 derniers mois", JEUDI);

const CALCULS: Calcul[] = [
  { genre: "limite", unite: "jours", mesure: "ca", de: "9000" },
  { genre: "limite", unite: "jours", mesure: "ca", a: "1500.5" },
  { genre: "limite", unite: "jours", mesure: "couverts", de: "200" },
  { genre: "limite", unite: "jours", mesure: "ticket", de: "30" },
  { genre: "limite", unite: "jours", mesure: "ca", de: "8000", rangs: [5] },
  { genre: "limite", unite: "jours", mesure: "ca", a: "8000", rangs: [4, 5] },
  { genre: "limite", unite: "jours", mesure: "ca", de: "9000", derniere: true },
  { genre: "limite", unite: "week ends", mesure: "ca", de: "10000", compris: true },
  { genre: "limite", unite: "semaines", mesure: "ca", de: "30000", a: "50000" },
  { genre: "limite", unite: "mois", mesure: "ca", a: "200000" },
  { genre: "tickets", de: "100" },
  { genre: "hors", quoi: "boissons" },
  { genre: "hors", quoi: "a emporter" },
  { genre: "rythme", quoi: "burgers", par: "semaine" },
  { genre: "rythme", quoi: "tarte au citron", par: "mois" },
  { genre: "couvrir", charge: "loyer" },
  { genre: "palmares", rang: 5, sens: "haut" },
  { genre: "palmares", rang: 6, sens: "bas" },
  { genre: "tickets", de: "50", a: "80.5" },
  { genre: "semaines", mesure: "ca" },
  { genre: "semaines", mesure: "couverts" },
  { genre: "semaines", mesure: "ticket" },
  { genre: "semaines", mesure: "achats" },
  { genre: "mois" },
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
  { genre: "gagner", cible: "5000", couverts: true },
  { genre: "ca_pour_part", sujet: "personnel", pct: "30" },
  { genre: "ca_pour_part", sujet: "matiere", pct: "27.5" },
  { genre: "gagner", cible: "3000", couverts: false },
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
  { genre: "mois_a", sujet: "personnel", unite: "pct", de: "35" },
  { genre: "mois_a", sujet: "matiere", unite: "pct", a: "27.5" },
  { genre: "mois_a", sujet: "marge", unite: "eur", de: "50000", compris: true },
  { genre: "mois_a", sujet: "resultat", unite: "eur", a: "0" },
  { genre: "mois_a", sujet: "resultat", unite: "eur", de: "0" },
  { genre: "achats_a", unite: "jours", de: "1000" },
  { genre: "achats_a", unite: "semaines", de: "5000", a: "9000" },
  { genre: "achats_a", unite: "mois", a: "60000" },
  { genre: "service_a", service: "soir", mesure: "ca", de: "4000" },
  { genre: "service_a", service: "midi", mesure: "couverts", a: "40" },
  { genre: "service_a", service: "soir", mesure: "ca", de: "6000", rangs: [4, 5] },
  { genre: "service_a", service: "soir", mesure: "ca", de: "6000", derniere: true },
  { genre: "service_palmares", service: "soir", sens: "haut" },
  { genre: "service_palmares", service: "midi", sens: "bas", rangs: [5] },
  { genre: "service_palmares", service: "soir", sens: "haut", semaine: true },
  { genre: "prix_carte", de: "20" },
  { genre: "prix_carte", quoi: "desserts", a: "8" },
  { genre: "sans_fiche" },
  { genre: "points", sujet: "personnel", points: "2", sens: -1 },
  { genre: "points", sujet: "matiere", points: "1.5", sens: 1 },
  { genre: "ticket_service", service: "midi" },
  { genre: "cout_planning" },
  { genre: "ventes_du_jour", rangs: [6], sens: "haut" },
  { genre: "ventes_du_jour", rangs: [5, 6], sens: "bas" },
  { genre: "service_palmares", service: "midi", sens: "haut", semaine: true, vise: 0 },
  { genre: "heures", de: 12, a: 14 },
  { genre: "heures", de: 22, a: 26 },
  { genre: "heures", de: 19, a: 30 },
  { genre: "heures", de: 24, a: 30 },
  { genre: "serie", de: "5000" },
  { genre: "serie", a: "4000.5" },
  { genre: "serie", de: "8000", compris: true },
  { genre: "par_couvert", quoi: "desserts" },
  { genre: "prix_achat", quoi: "saumon", pct: "10", sens: 1 },
  { genre: "prix_achat", quoi: "electricite", pct: "2.5", sens: -1 },
  { genre: "autonomie" },
  { genre: "tenir_baisse", pct: "12.5" },
  { genre: "produits_achetes" },
  { genre: "ventes_du_service", service: "soir", sens: "haut" },
  { genre: "ventes_du_service", service: "midi", rangs: [5], sens: "bas" },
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
    [
      "et le midi",
      { genre: "service_a", service: "soir", mesure: "ca", de: "4000" },
      { genre: "service_a", service: "midi", mesure: "ca", de: "4000" },
    ],
    [
      "et a plus de 36 %",
      { genre: "mois_a", sujet: "personnel", unite: "pct", a: "33" },
      { genre: "mois_a", sujet: "personnel", unite: "pct", de: "36" },
    ],
    [
      "et le cout matiere",
      { genre: "mois_a", sujet: "personnel", unite: "pct", de: "36" },
      { genre: "mois_a", sujet: "matiere", unite: "pct", de: "36" },
    ],
    [
      "et le pire",
      { genre: "service_palmares", service: "soir", sens: "haut" },
      { genre: "service_palmares", service: "soir", sens: "bas" },
    ],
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
    "combien de personnes ce soir",
    "ca du soir en novembre",
    "le meilleur plat du soir",
    "quels salaries n ont pas de fiche",
    "quel produit a le plus augmente",
    "masse salariale du mois",
  ])("« %s » n'est pas un calcul", (q) => expect(calculDemande(q, JEUDI)).toBeNull());

  it("met la période la plus récente devant", () => {
    expect(relireEcart("difference de ca entre octobre et novembre", JEUDI)).toBe(
      "difference de ca novembre par rapport a octobre",
    );
    expect(relireEcart("ca entre octobre et novembre", JEUDI)).toBe("ca entre octobre et novembre");
  });

  it("relit les comparaisons et les classements dits autrement (tour 22)", () => {
    for (const [dit, lu] of [
      ["les meilleures ventes d hier", "produits les plus vendus d hier"],
      ["quelle charge a le plus pese ce mois ci", "mes plus grosses charges ce mois ci"],
      ["ou acheter du beurre moins cher", "prix du beurre"],
      ["combien j ai en caisse", "especes en caisse"],
      ["ca de novembre face a la meme periode l an dernier", "ca de novembre par rapport a l an dernier"],
      ["on fait plus de couverts que l an dernier", "couverts plus que l an dernier"],
      ["je gagne plus que l an dernier", "resultat par rapport a l an dernier"],
    ])
      expect(relireRaccourci(dit!), dit).toBe(lu);
  });

  it("relit les questions dictées et les mois (tour 23)", () => {
    for (const [dit, lu] of [
      ["j aimerais bien connaitre la marge de novembre", "je voudrais savoir la marge de novembre"],
      ["quel est mon plus mauvais mois de l annee", "ventes par mois de l annee"],
      ["quel est le plat le plus rentable", "quel plat est le plus rentable"],
      ["est ce que je perds de l argent le lundi", "ca vaut le coup d ouvrir le lundi"],
      ["quel fournisseur est le plus cher pour le beurre", "prix du beurre"],
      ["si mon loyer augmente de 200 euros", "combien de ca pour financer une depense de 200 euros"],
      ["si le loyer augmente de 3 %", "si le loyer augmente de 3 %"],
    ])
      expect(relireRaccourci(dit!), dit).toBe(lu);
  });

  it("relit les questions courantes de direction (tour 24)", () => {
    for (const [dit, lu] of [
      ["combien j ai en banque ce matin", "combien j ai en banque"],
      ["combien me coute un dimanche en personnel", "cout du personnel le dimanche"],
      ["quel est le meilleur creneau du samedi", "meilleur service par service le samedi"],
      ["quel service marche le mieux le samedi", "ventes par service mieux le samedi"],
      ["si je baisse mes achats de 3 points", "si je baisse mon cout matiere de 3 points"],
      ["comment on calcule le prix de vente", "c est quoi le coefficient multiplicateur"],
      ["ca de ce matin", "ca de ce matin"],
    ])
      expect(relireRaccourci(dit!), dit).toBe(lu);
  });

  it("relit les sorties d'argent, les pannes et les raccourcis du tour 26", () => {
    for (const [dit, lu] of [
      ["depenses prevues en janvier", "l argent qui sortira en janvier"],
      ["combien je vais payer la semaine prochaine", "l argent qui sortira la semaine prochaine"],
      ["combien d argent est sorti la semaine derniere", "argent sorti la semaine derniere"],
      ["combien il me reste a depenser en achats ce mois ci", "budget achats ce mois ci"],
      ["factures en retard de transgourmet", "factures a payer chez transgourmet"],
      ["factures en retard de novembre", "factures en retard de novembre"],
      ["il reste combien samedi", "resultat samedi"],
      ["il reste combien de tomates", "il reste combien de tomates"],
      ["pannes en cours", "materiel en panne"],
      ["combien de cdi et de cdd", "combien de salaries j ai"],
      ["quel mois je paie la tva", "quand payer la tva"],
      ["qui vend le beurre le moins cher", "prix du beurre"],
      ["prochain entretien de la clim", "entretiens a prevoir"],
      ["quel est mon creux de la semaine", "quel jour je vends le moins"],
    ])
      expect(relireRaccourci(dit!), dit).toBe(lu);
  });
  it("relit les évolutions et les parts (tour 25)", () => {
    for (const [dit, lu] of [
      ["evolution du ticket moyen", "ticket moyen mois par mois sur les 12 derniers mois"],
      ["evolution des couverts sur 6 mois", "couverts mois par mois sur les 6 derniers mois"],
      ["quelle categorie se vend le mieux", "ventes par categorie"],
      ["les 3 meilleurs jours de novembre", "meilleure journee de novembre"],
      ["objectif de food cost a 28 %", "achats pour rester a 28 %"],
      ["combien rapporte le dimanche", "ca vaut le coup d ouvrir le dimanche"],
      ["evolution du ca", "evolution du ca"],
    ])
      expect(relireRaccourci(dit!), dit).toBe(lu);
  });

  it("relit les raccourcis du téléphone", () => {
    expect(relireRaccourci("ca desserts novembre")).toBe("ca des desserts novembre");
    expect(relireRaccourci("ca novembre")).toBe("ca novembre");
    expect(relireRaccourci("est ce que je peux embaucher un serveur a 2000 € net")).toBe(
      "combien de ca pour financer un salaire de 2000 euros",
    );
    expect(relireRaccourci("qui n a pas travaille cette semaine")).toBe("qui est en repos cette semaine");
    expect(relireRaccourci("quand est ce que j ai atteint mon seuil ce mois ci")).toBe(
      "seuil de rentabilite ce mois ci",
    );
    expect(relireRaccourci("est ce que mes ventes de vin baissent")).toBe("mes ventes de vin");
    expect(relireRaccourci("est ce que je paie trop cher le beurre")).toBe("prix du beurre");
  });
});

describe("bénéfice visé, dit autrement (C19-363)", () => {
  it.each([
    ["quel ca pour gagner 5000 € par mois", "gagner", "5000"],
    ["quel chiffre d'affaires pour un bénéfice de 5 000 €", "gagner", "5000"],
    ["quel ca faire pour dégager 4000 euros de bénéfice", "gagner", "4000"],
  ])("« %s »", (q, genre, cible) => {
    expect(calculDemande(normaliser(q), "2026-12-24")).toMatchObject({ genre, cible });
  });
  it("« de plus » : seulement les ventes en plus", () => {
    expect(calculDemande(normaliser("combien de couverts pour gagner 5000 € de plus par mois"), "2026-12-24")).toEqual({
      genre: "financer",
      montant: "5000",
      salaire: false,
    });
  });
});

describe("« gagner » sans argent (C19-366)", () => {
  it.each(["quelles ventes pour gagner une étoile", "combien de clients pour gagner 2 clients fidèles"])(
    "« %s » : aucun calcul",
    (q) => {
      const c = calculDemande(normaliser(q), "2026-12-24");
      expect(c?.genre).not.toBe("gagner");
      expect(c?.genre).not.toBe("financer");
    },
  );
  it("« 50 € » reste une somme", () => {
    expect(calculDemande(normaliser("quel ca pour gagner 50 € par mois"), "2026-12-24")).toMatchObject({ cible: "50" });
  });
});
