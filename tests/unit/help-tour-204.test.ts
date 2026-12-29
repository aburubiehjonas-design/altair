import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { guidesFor, HELP_GUIDES, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { phrasesOf, PHRASE_SLUGS } from "@/lib/help/guide-phrases";
import { helpEmergency } from "@/lib/help/urgence";
import { autreLangue } from "@/lib/search/autre-langue";
import { emergencyFor } from "@/lib/search/secours";

const tous = guidesFor({ can: () => true, open: () => true });

/** La question, sa langue, et le titre de la consigne française attendue. */
it.each([
  ["fire in the kitchen", "en", "Un feu en cuisine"],
  ["there is a fire", "en", "Un feu en cuisine"],
  ["he is on fire", "en", "Un feu en cuisine"],
  ["gas leak", "en", "Odeur de gaz"],
  ["i can smell gas", "en", "Odeur de gaz"],
  ["i burned my hand", "en", "Une brûlure"],
  ["i cut my finger badly", "en", "Une coupure"],
  ["he is bleeding a lot", "en", "Une personne saigne beaucoup"],
  ["a customer is choking", "en", "Une personne s'étouffe"],
  ["my colleague fainted", "en", "Une personne ne réagit plus"],
  ["i can't breathe", "en", "Une personne ne réagit plus"],
  ["a customer is allergic and cannot breathe", "en", "Une réaction allergique"],
  ["a man has a knife", "en", "Une personne violente"],
  ["he got an electric shock", "en", "Une personne électrocutée"],
  ["call an ambulance", "en", "Besoin d'aide tout de suite"],
  ["incendio en la cocina", "es", "Un feu en cuisine"],
  ["huele a gas", "es", "Odeur de gaz"],
  ["me he quemado la mano", "es", "Une brûlure"],
  ["mi compañero no respira", "es", "Une personne ne réagit plus"],
  ["incêndio na cozinha", "pt", "Un feu en cuisine"],
  ["queimei a mão", "pt", "Une brûlure"],
  ["o cliente está a engasgar-se", "pt", "Une personne s'étouffe"],
  ["حريق في المطبخ", "ar", "Un feu en cuisine"],
  ["رائحة غاز قوية", "ar", "Odeur de gaz"],
  ["زميلي لا يتنفس", "ar", "Une personne ne réagit plus"],
  ["厨房着火了", "zh", "Un feu en cuisine"],
  ["客人噎住了", "zh", "Une personne s'étouffe"],
  ["我烫伤了", "zh", "Une brûlure"],
  ["同事晕倒了", "zh", "Une personne ne réagit plus"],
  ["রান্নাঘরে আগুন লেগেছে", "bn", "Un feu en cuisine"],
  ["আমার হাত পুড়ে গেছে", "bn", "Une brûlure"],
  ["சமையலறையில் தீ பிடித்தது", "ta", "Un feu en cuisine"],
  ["அவர் மயங்கி விழுந்தார்", "ta", "Une personne ne réagit plus"],
])("urgence : « %s »", (q, langue, titre) => {
  for (const e of [helpEmergency(q), emergencyFor(q)]) {
    expect(e?.title).toBe(titre);
    expect(e?.dite?.langue).toBe(langue);
    // Un numéro à appeler dans la langue de la personne, et les mêmes numéros à toucher.
    expect(e?.dite?.texte).toMatch(/\b1[578]\b.*\b112\b/s);
    expect(e?.numbers.length).toBeGreaterThan(0);
  }
});

it("les numéros de chaque consigne traduite sont ceux de la consigne française", () => {
  for (const q of [
    "fire",
    "gas leak",
    "i burned my hand",
    "bleeding",
    "choking",
    "electric shock",
    "fainted",
    "robbery",
  ]) {
    const e = emergencyFor(q)!;
    for (const n of e.dite!.texte.match(/\b1[578]\b|\b112\b/g)!) expect(e.numbers, q).toContain(n);
  }
});

it.each([
  "how to fire an employee",
  "fire extinguisher check",
  "i burned the rice",
  "cut the vegetables",
  "power cut",
  "gas bill",
  "se ha quemado el arroz",
  "se ha cortado la luz",
  "消防演习",
  "emergency exit",
])("pas une urgence : « %s »", (q) => expect(helpEmergency(q)?.dite).toBeUndefined());

it.each([
  ["where is my payslip", "trouver-ma-fiche-de-paie"],
  ["when do i work tomorrow", "voir-mon-planning"],
  ["i am sick today", "envoyer-mon-arret-maladie"],
  ["i want holidays", "demander-une-absence"],
  ["i need an advance on my salary", "demander-un-acompte"],
  ["i forgot to clock in", "prevenir-dun-retard"],
  ["dónde está mi nómina", "trouver-ma-fiche-de-paie"],
  ["quero férias", "demander-une-absence"],
  ["أنا مريض", "envoyer-mon-arret-maladie"],
  ["我要请假", "demander-une-absence"],
  ["我的工资单在哪里", "trouver-ma-fiche-de-paie"],
  ["আমি অসুস্থ", "envoyer-mon-arret-maladie"],
  ["சம்பள சீட்டு எங்கே", "trouver-ma-fiche-de-paie"],
])("salarié : « %s »", (q, slug) => {
  const lue = autreLangue(q)!;
  const hits = searchHelp(lue.fr!, SALARIE_GUIDES, 8, SALARIE_ANSWERS);
  expect(hits.guides[0]?.slug ?? hits.missing).toBe(slug);
});

it.each([
  ["how to add an employee", "ajouter-un-salarie"],
  ["how do i order from a supplier", "passer-une-commande"],
  ["print the labels", "imprimer-une-etiquette-dlc"],
  ["the fridge is broken", "signaler-une-panne"],
  ["怎么添加员工", "ajouter-un-salarie"],
  ["冰箱坏了", "signaler-une-panne"],
])("gérant : « %s »", (q, slug) => expect(searchHelp(autreLangue(q)!.fr!, tous).guides[0]?.slug).toBe(slug));

it("une écriture reconnue sans la question : on le dit dans la langue, avec le 112", () => {
  for (const [q, langue] of [
    ["豆腐在哪里买", "zh"],
    ["كيف حالك", "ar"],
    ["কেমন আছেন", "bn"],
    ["எப்படி இருக்கீங்க", "ta"],
  ]) {
    const lue = autreLangue(q!)!;
    expect([lue.langue, lue.fr]).toEqual([langue, null]);
    expect(lue.dit).toContain("112");
  }
});

it.each(["moi brûlé main", "moi coupé doigt"])("français hésitant : « %s »", (q) =>
  expect(helpEmergency(q)?.title).toMatch(/brûlure|coupure|blessée/),
);

it("aucune phrase française n'est prise pour une autre langue", () => {
  const phrases = [
    ...PHRASE_SLUGS.flatMap(phrasesOf),
    ...HELP_GUIDES.flatMap((g) => [g.title, ...g.words, ...g.steps, g.tip ?? ""]),
  ];
  for (const f of ["src/lib/ialtair/usages.ts", "src/lib/ialtair/urgences.ts"])
    for (const m of readFileSync(f, "utf8").matchAll(/"([^"]{4,200})"/g)) phrases.push(m[1]!);
  expect(phrases.length).toBeGreaterThan(10_000);
  expect(phrases.filter((p) => autreLangue(p))).toEqual([]);
});
