import { describe, expect, it } from "vitest";
import {
  peutEtreUnLot,
  codeSerre,
  entrepriseCherchee,
  estIban,
  montantCherche,
  rechercheNettoyee,
  sansMesure,
} from "@/lib/search/numbers";
import { pastedPath } from "@/lib/search/pages";
import { sansGeste } from "@/lib/search/phrase";
import { typedDay } from "@/lib/search/days";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { changedVisible, hiddenItems, mergeHomeItems, HOME_ITEMS } from "@/lib/home/prefs";

// Audit 360°, chantier 08, tour 39 : numéros, montants et dates écrits de toutes les façons.
describe("ce qui est tapé ou collé dans la recherche", () => {
  it.each([
    ["01‑23‑45‑67‑89", "01-23-45-67-89"],
    ["\u202a+33 1 23 45 67 89\u202c", "+33 1 23 45 67 89"],
    ["beur\u00adre\u200e", "beurre"],
    ["\ufb01che ＢＥＵＲＲＥ", "fiche BEURRE"],
    ["« FA-2026-0042 »", "FA-2026-0042"],
    ["facture n°FA-2026-0042", "facture n° FA-2026-0042"],
    ["#0042", "0042"],
    ["tel:+33123456789", "+33123456789"],
    ["menu\u202f été\n", "menu été"],
    ["plat n1", "plat n1"],
    // C08-247 : dictée et clavier du téléphone.
    ["Boucherie.", "Boucherie"],
    ["Camille, Dupont", "Camille Dupont"],
    ["Camille (cuisine) !", "Camille cuisine"],
    ["48,50 €", "48,50 €"],
    ["où est le lot ?", "où est le lot ?"],
  ])("nettoie %s", (tape, propre) => expect(rechercheNettoyee(tape)).toBe(propre));

  it.each(
    // prettier-ignore
    ["1593,95", "1 593,95 €", "1.593,95", "1,593.95", "€1593.95", "€ 1 593,95", "1593,95 EUR", "1593,95 eur ttc", "1593€95", "-1593,95", "+1593,95", "- 1 593,95 €", "1’593,95"],
  )("montant %s", (q) => expect(montantCherche(q)).toBe("1593.95"));
  it("un euro sans centimes, un seul chiffre de centimes avec la devise", () => {
    expect(montantCherche("185 €")).toBe("185.00");
    expect(montantCherche("12,5 €")).toBe("12.50");
  });
  it.each(["1593", "1,234", "12.5", "15/12", "1593,950", "lot 1593,95"])("%s n'est pas un montant", (q) =>
    expect(montantCherche(q)).toBeNull(),
  );

  it.each(["12345678900012", "123.456.789.00012", "SIRET : 123 456 789 00012", "siret n° 123-456-789-00012"])(
    "SIRET %s",
    (q) => expect(entrepriseCherchee(q)).toBe("12345678900012"),
  );
  it.each(["123 456 789", "siren 123456789", "FR12123456789", "TVA FR 12 123 456 789"])("SIREN %s", (q) =>
    expect(entrepriseCherchee(q)).toBe("123456789"),
  );
  it.each(["01 23 45 67 89", "tva", "siret", "12345"])("%s ne désigne pas une entreprise", (q) =>
    expect(entrepriseCherchee(q)).toBeNull(),
  );

  it("numéro de pièce sans ses séparateurs, jamais un mot ordinaire", () => {
    for (const q of ["FA20260042", "FA/2026/0042", "fa2026-0042", "FA_2026_0042"])
      expect(codeSerre(q)).toBe("fa20260042");
    for (const q of ["boulangerie", "0042", "coca 1.5", "lot12"]) expect(codeSerre(q)).toBeNull();
  });

  it("téléphone avec des barres, une date reste une date", () => {
    expect(chiffresTelephone("01/23/45/67/89")).toBe("123456789");
    expect(chiffresTelephone("23/12/2026")).toBe("");
  });

  it.each([
    ["15 12 2026", "2026-12-15"],
    ["15122026", "2026-12-15"],
    ["2026/12/15", "2026-12-15"],
    ["15 / 12 / 2026", "2026-12-15"],
    ["15dec", "2026-12-15"],
    ["15 décembre 26", "2026-12-15"],
    ["mar. 15/12", "2026-12-15"],
    ["15/12/2026 12h30", "2026-12-15"],
    ["mardi 15", "2026-12-15"],
    ["lundi 15", "2027-02-15"],
    ["le 15", "2026-12-15"],
    ["le 3", "2027-01-03"],
  ])("date %s", (q, day) => expect(typedDay(q, "2026-12-25")).toBe(day));
  it.each(["15", "lundi 32", "le 45", "99122026", "mars 15"])("%s n'est pas une date", (q) =>
    expect(typedDay(q, "2026-12-25")).toBeNull(),
  );
});

describe("« Personnaliser » ouvert sur deux écrans", () => {
  const all = HOME_ITEMS.map((i) => i.key);
  const sans = (...keys: string[]) => all.filter((k) => !keys.includes(k));
  it("le second enregistrement ne remet pas ce que le premier a masqué", () => {
    const first = mergeHomeItems(null, changedVisible(null, all, sans("bref")));
    const second = mergeHomeItems(first, changedVisible(first, all, sans("modules")));
    expect([...hiddenItems(second)].sort()).toEqual(["bref", "modules"]);
  });
  it("une case recochée revient bien", () => {
    const first = mergeHomeItems(null, sans("bref", "jour"));
    expect(changedVisible(first, sans("bref", "jour"), sans("jour"))).toEqual(sans("jour"));
  });
});

describe("quantités, IBAN et adresses collées (C08-257, C08-258)", () => {
  it.each([
    ["2 kg beurre", "beurre"],
    ["beurre doux 250g", "beurre doux"],
    ["frigo 3°C", "frigo"],
    ["huile 5 L tournesol", "huile tournesol"],
    ["bouteille 6x75cl", "bouteille"],
    ["tva 5,5 %", "tva"],
    // Un numéro de lot ou une référence reste entier.
    ["0512G", "0512G"],
    ["L24-118", "L24-118"],
    ["lot 4587", "lot 4587"],
  ])("« %s » cherche « %s »", (q, want) => {
    expect(sansMesure(q)).toBe(want);
  });
  it("un IBAN n'est ni un téléphone ni un lot", () => {
    expect(estIban("FR76 3000 6000 0112 3456 7890 189")).toBe(true);
    expect(estIban("FR7630006000011234567890189")).toBe(true);
    for (const q of ["FR40123456789", "FA20260042", "boulangerie 2026"]) expect(estIban(q)).toBe(false);
  });
  it("une adresse d'ALTAIR donne son chemin, une autre adresse non", () => {
    expect(pastedPath("https://altair.paris/achats/commandes?e=1")).toBe("/achats/commandes");
    expect(pastedPath("altair.paris/rh/conges/")).toBe("/rh/conges");
    expect(pastedPath("https://autre.exemple/achats")).toBeNull();
    expect(pastedPath("altair")).toBeNull();
  });
});

describe("une action tapée (C08-261)", () => {
  it("le geste en tête ne cache plus la page", () => {
    expect(sansGeste("relire les avis")).toBe("avis");
    expect(sansGeste("poser des congés")).toBe("congés");
    for (const q of ["réparer", "facture boucherie", "maître d'hôtel", "ouvrir le"]) expect(sansGeste(q)).toBe(q);
  });
});

it("un numéro de lot, ou une phrase avec un chiffre (C08-265)", () => {
  for (const q of ["L-42", "L42 B7", "lot 2027", "LOTS 2027", "240615", "tomate 12", "15/12", "01 23 45"])
    expect(peutEtreUnLot(q), q).toBe(true);
  for (const q of ["smic 2027", "inventaire au 31 décembre", "' OR 1=1 --", "<b>1</b>", "%E9"])
    expect(peutEtreUnLot(q), q).toBe(false);
});
