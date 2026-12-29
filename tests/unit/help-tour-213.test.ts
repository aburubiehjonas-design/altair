import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { MY_STATES, STATES, statesAsked } from "@/lib/help/etats";
import { phrasesOf } from "@/lib/help/guide-phrases";
import { enToutesLettres } from "@/lib/help/sms";

const GERANT = guidesFor({ can: () => true, open: () => true });
const gerant = (q: string) => searchHelp(q, GERANT);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);

describe("tour 213 : l'aide dit ce que veut dire une étiquette d'état", () => {
  it("chaque étiquette expliquée existe encore dans l'écran d'où elle vient", () => {
    const gone = [...STATES, ...MY_STATES].filter(
      (s) => !existsSync(s.from) || !readFileSync(s.from, "utf8").includes(s.label),
    );
    expect(gone.map((s) => `${s.from} : ${s.label}`)).toEqual([]);
  });

  it("chaque guide proposé existe dans le bon espace", () => {
    const missing = (states: typeof STATES, guides: readonly { slug: string }[]) =>
      states.filter((s) => s.guide && !guides.some((g) => g.slug === s.guide)).map((s) => s.guide);
    expect(missing(STATES, GERANT)).toEqual([]);
    expect(missing(MY_STATES, SALARIE_GUIDES)).toEqual([]);
  });

  it("nommée avec son endroit, chaque étiquette reçoit son propre sens", () => {
    const wrong = STATES.filter(
      (s) => !gerant(`${s.where} : que veut dire « ${s.label} »`).states?.list.some((x) => x.text === s.text),
    );
    expect(wrong.map((s) => `${s.where} : ${s.label}`)).toEqual([]);
    expect(MY_STATES.filter((s) => !salarie(`que veut dire ${s.label}`).states).map((s) => s.label)).toEqual([]);
  });

  it.each([
    ["ma facture est marquée doublon", "Contrôle des factures", "traiter-une-facture-en-double"],
    ["pourquoi c'est écrit sans commande sur ma facture", "Contrôle des factures", undefined],
    ["le thermomètre est non fiable", "Thermomètres", "verifier-un-thermometre"],
    ["ma publication est en échec", "Instagram et Facebook", "relancer-une-publication"],
    ["pourquoi mon papier est à vérifier", "Papiers du restaurant", "dater-un-papier-a-verifier"],
    ["il y a écrit pas venu alors qu'il était là", "Pointages du jour", "corriger-un-pointage"],
    ["c'est quoi stock dormant", "Rotation du stock", "reperer-le-stock-qui-dort"],
    ["sans shift prévu ça veut dire quoi", "Pointages du jour", "faire-le-planning"],
  ])("« %s »", (q, where, guide) => {
    const hits = gerant(q);
    expect(hits.states?.list.map((s) => s.where)).toEqual([where]);
    expect(hits.guides[0]?.slug).toBe(guide);
  });

  it("sans dire où, l'aide donne le sens de chaque endroit", () => {
    expect(gerant("que veut dire le badge à vérifier").states?.list.length).toBeGreaterThan(1);
    expect(gerant("que veut dire en attente").states).toBeUndefined();
    expect(gerant("que veut dire en attente").terms[0]?.slug).toBe("en-attente");
  });

  it.each([
    "comment mettre un produit en rupture",
    "mon salarié est en retard",
    "c'est quoi un écart de caisse",
    "le plat est réservé aux allergiques",
    "j'ai reçu une facture sans commande que faire",
    "qu'est-ce que mon associé a changé",
    "la commande est marquée en retard mais c'est normal",
    "étiquette sans fiche",
    "à quoi sert le bouton À vérifier",
  ])("« %s » parle d'autre chose", (q) => {
    expect(gerant(q).states).toBeUndefined();
  });

  it("une question connue garde toujours son guide", () => {
    const lost = GERANT.flatMap((g) =>
      phrasesOf(g.slug)
        // La recherche complète est lente : seules les phrases qui nomment une étiquette y passent.
        .filter((p) => statesAsked(enToutesLettres(p)))
        .filter((p) => {
          const hits = gerant(p);
          return hits.states && !hits.guides.includes(g);
        })
        .map((p) => `${p} (${g.slug})`),
    );
    expect(lost).toEqual([]);
  });

  it("la réponse d'ALTAIR à une demande en attente reste la même pour un salarié", () => {
    expect(salarie("ma demande est en attente").missing).toMatch(/responsable/);
    expect(salarie("que veut dire refusée").states?.label).toBe("Refusée");
  });
});
