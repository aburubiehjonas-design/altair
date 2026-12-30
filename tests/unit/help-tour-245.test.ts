import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { helpEmergency } from "@/lib/help/urgence";
import { searchKey } from "@/lib/search/pages";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/**
 * Audit 360°, chantier 17, tour 245. Le texte comparé n'a plus son « s » final (« commis » se lit « commi ») : une règle écrite
 * « commis » ne se déclenchait jamais. Environ 90 mots étaient dans ce cas.
 */
describe("tour 245 : aucune règle n'attend un mot que la recherche ne produit jamais", () => {
  it("chaque mot entier d'une règle peut être lu", () => {
    const wrong: string[] = [];
    for (const file of readdirSync("src/lib/help").filter((f) => f.endsWith(".ts"))) {
      const source = readFileSync(`src/lib/help/${file}`, "utf8");
      if (!/searchKey|asked/.test(source)) continue;
      source.split("\n").forEach((line, i) => {
        if (/^\s*(?:\/\/|\*|\/\*|text:|title|from:|"|import|si:)/.test(line)) return;
        for (const [, rule = ""] of line.matchAll(/\/((?:\\.|\[[^\]]*\]|[^/\n\\])+)\//g))
          for (const [, word = ""] of rule.matchAll(/(?:^|[ (|:])([a-z]{4,})(?=[ |)])/g))
            if (searchKey(word) !== word) wrong.push(`${file}:${i + 1} « ${word} » se lit « ${searchKey(word)} »`);
      });
    }
    expect(wrong).toEqual([]);
  });
});

describe("tour 246 : mots enfin reconnus, et restes de la relecture de la PR 3006", () => {
  it.each([
    ["mon commis est fatigué", /médecine du travail/],
    ["mon commis a de la fièvre", /aux aliments/],
    ["j'ai un panaris", /aux aliments/],
    ["mon salarié travaille sans contrat", /CDI/],
    ["repos entre deux services", /11 heures/],
    ["mon salarié est allergique aux gants en latex", /nitrile/],
    ["un client a frappé ma serveuse", /accident du travail/],
    ["un client a mis une main aux fesses de ma serveuse", /accident du travail/],
    ["le cuisinier a donné un coup de poing", /Séparez-les/],
    ["bagarre en cuisine", /Séparez-les/],
  ])("responsable : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    "le cuisinier a donné un coup de main",
    "un client a touché mon serveur par sa gentillesse",
    "un client est allergique au latex",
    "imprimer un contrat pour un salarié",
  ])("responsable, sujet courant : « %s »", (q) => expect(gerant(q)).not.toMatch(/Séparez-les|CDI|nitrile/));
  it.each([
    ["j'ai jamais eu de contrat", /par écrit/],
    ["on me paye jamais mes heures", /3 ans/],
  ])("salarié : « %s »", (q, text) => expect(salarie(q)).toMatch(text));
  it("« mon chef me tape sur les nerfs » n'est pas un coup", () =>
    expect(salarie("mon chef me tape sur les nerfs")).not.toMatch(/116 006/));
  it("« j'ai mis ma main sur la plaque » est une brûlure", () => {
    expect(JSON.stringify(helpEmergency("j'ai mis ma main sur la plaque"))).toBe(
      JSON.stringify(helpEmergency("je me suis brûlé la main")),
    );
    expect(helpEmergency("j'ai mis la main sur une bonne affaire")).toBeNull();
  });
});

describe("tour 247 : l'arrêt maladie envoyé par un salarié", () => {
  it.each(["un salarié m'a envoyé son arrêt maladie", "mettre l'arrêt de lou au planning"])("« %s »", (q) =>
    expect(searchHelp(q, ALL, 3).guides[0]?.slug).toBe("poser-un-arret-recu"),
  );
  it("mon salarié est malade : l'absence se note au planning", () =>
    expect(searchHelp("noter un arrêt maladie", ALL, 3).guides[0]?.slug).toBe("poser-une-absence"));
});

describe("tour 247 : un responsable qui a lui aussi un patron", () => {
  it.each([
    ["mon patron me paye pas", /par écrit/],
    ["mon patron veut me payer au noir", /^Refusez/],
    ["mon patron veut que je démissionne", /Personne ne peut/],
    ["mon patron garde les pourboires", /l'équipe qui sert/],
    ["je suis malade mais mon patron veut que je vienne", /arrêt de travail/],
    ["j'ai été viré par sms", /lettre/],
    ["je veux aller aux prud'hommes", /12 mois/],
    ["je suis enceinte et je porte lourd", /adapté/],
    ["mon responsable me paye pas", /par écrit/],
  ])("espace du responsable : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each([
    ["payer un extra au noir", /45 000/],
    ["convocation aux prud'hommes", /Ne répondez rien à chaud/],
    ["une salariée est enceinte", /protégée/],
  ])("le gérant garde sa réponse : « %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it("« mon chef boit au travail » reste une question de gérant", () =>
    expect(gerant("mon chef boit au travail")).not.toMatch(/autre responsable/));
});

describe("tour 247 : nouveautés 0.3462", () => {
  it("malade pendant ses congés, des deux côtés", () => {
    expect(gerant("un salarié est tombé malade pendant ses congés")).toMatch(/reviennent à son solde/);
    expect(salarie("je suis tombé malade pendant mes vacances")).toMatch(/reviennent à votre solde/);
    expect(salarie("mon patron m'appelle pendant mes vacances")).toMatch(/pas obligé/);
  });
  it("étudiant étranger et rappel avant service", () => {
    expect(salarie("combien d'heures un étudiant étranger peut faire")).toMatch(/964 heures/);
    expect(searchHelp("je veux un rappel avant mon service", SALARIE_GUIDES, 3).guides[0]?.slug).toBe(
      "recevoir-un-rappel-avant-mon-service",
    );
  });
});

describe("tour 247 : relecture de la PR 3025", () => {
  it.each([
    ["mon chef m'a mis aux prud'hommes", /Ne répondez rien à chaud/],
    ["mon chef m'attaque aux prud'hommes", /Ne répondez rien à chaud/],
    ["mon chef me menace d'aller aux prud'hommes", /Ne répondez rien à chaud/],
    ["mon chef me vole dans la caisse", /sans preuve/],
    ["mon directeur me vole de l'argent", /sans preuve/],
    ["mon chef me harcèle", /./],
  ])("« %s »", (q, text) => expect(gerant(q)).toMatch(text));
  it.each(["mon chef me demande une rupture conventionnelle", "mon chef me réclame son solde de tout compte"])(
    "le gérant n'est pas renvoyé à son responsable : « %s »",
    (q) => expect(gerant(q)).not.toMatch(/votre responsable/),
  );
  it.each([
    "le chef a mis un coup de propre",
    "le chef a mis un coup de neuf à la carte",
    "le commis a mis un coup de torchon",
    "le plongeur a donné un coup de serpillière",
    "le chef a donné un coup de couteau dans la viande",
  ])("pas une bagarre : « %s »", (q) => {
    expect(gerant(q)).not.toMatch(/Séparez-les/);
    expect(helpEmergency(q)).toBeNull();
  });
  it("un vrai coup reste une bagarre", () =>
    expect(gerant("le chef a donné un coup de poing")).toMatch(/Séparez-les|accident du travail/));
  it("un contrat de mutuelle n'est pas un contrat de travail", () =>
    expect(gerant("un salarié sans contrat de mutuelle")).not.toMatch(/CDI/));
  it("plaque touchée, coup de couteau reçu : une consigne d'urgence", () => {
    expect(helpEmergency("j'ai touché la plaque avec la main")?.text).toMatch(/eau/);
    expect(helpEmergency("un client a poignardé mon serveur")?.numbers.length).toBeGreaterThan(0);
  });
});
