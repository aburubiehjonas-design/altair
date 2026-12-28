import { describe, expect, it } from "vitest";
import { guidesFor, heardQuestion, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { son } from "@/lib/help/oreille";
import { helpEmergency } from "@/lib/help/urgence";

const gerant = guidesFor({ can: () => true, open: () => true });
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

describe("aide : les détails du contre-audit (tour 185)", () => {
  it.each([
    ["le lait est dehors depuis ce matin", "ne goûtez pas"],
    ["la viande est encore bonne", "ne goûtez pas"],
    ["j'ai fait tomber le steak par terre", "se jette"],
    ["on me demande de changer l'étiquette, la date est fausse", "c'est normal"],
  ])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it("« mon banquier m'appelle pour un code » : une arnaque", () =>
    expect(searchHelp("mon banquier m'appelle pour un code", gerant).missing).toContain("arnaque"));
  it.each(["mon plat est sorti à table 4", "le frigo est dehors"])("« %s » parle d'autre chose", (q) =>
    expect(salarie(q).missing).toBeNull(),
  );
});

describe("aide : les questions de l'équipe, côté gérant (tour 186)", () => {
  it.each([
    ["la viande est restée dehors", "2 heures"],
    ["j'ai la gastro", "aux aliments"],
    ["un cuisinier est enrhumé", "masque"],
    ["un client drague ma serveuse", "protéger votre équipe"],
    ["les mains de mon plongeur sont abîmées", "médecine du travail"],
    ["un salarié a un examen", "5 jours"],
    ["un salarié fait le ramadan", "sans y être obligé"],
    ["un salarié est fatigué", "Allégez"],
    ["un salarié porte trop lourd", "chariot"],
    ["un salarié utilise son téléphone", "la règle"],
    ["le serveur s'est trompé de plat", "refaites-le"],
  ])("« %s »", (q, dit) => expect(searchHelp(q, gerant).missing).toContain(dit));
  it.each([
    "menu spécial ramadan",
    "la sauce est encore en stock",
    "le chef est fatigué du bruit",
    "un salarié est en arrêt maladie",
    "combien de plats par client",
  ])("« %s » garde ses guides", (q) => expect(searchHelp(q, gerant).missing).toBeNull());
});

describe("aide : écrit comme on l'entend (tour 187)", () => {
  it.each([
    ["le poulé sen mauvai", "Ne le goûtez pas"],
    ["le frigo é cho", "gardez la porte fermée"],
    ["un client é bouré", "plus d'alcool"],
    ["client par san payé", "sur votre paie"],
    ["le chef cri tro", "inspection du travail"],
    ["jcompran pa le chef", "me montrer"],
    ["ya du ver dan la salade", "toute la préparation"],
    ["ou je not les temperature", "tablette d'hygiène"],
    ["les toilete son bouché", "un mot sur la porte"],
    ["jai un examin", "5 jours"],
    ["cé mon premié jour", "dix minutes avant"],
    ["mon colegue vien pa", "trouver quelqu'un"],
    ["jai casé un vere", "responsable"],
    ["jai pa manger", "20 minutes"],
    ["jai trouver un telefone", "lieu sûr"],
    ["un client ma drager", "pas à l'accepter"],
    ["la viande et resté deor", "Ne le goûtez pas"],
    ["le client veu savoir si ya du glutene", "jamais de mémoire"],
  ])("« %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));
  it("sous la règle relue, les guides aussi : « le poulé sen mauvai »", () =>
    expect(searchHelp("le poulé sen mauvai", gerant).guides.length).toBeGreaterThan(0));
  it.each(["il s'étouf", "elle a perdu conaissance"])("« %s » reste une urgence", (q) =>
    expect(helpEmergency(q)).not.toBeNull(),
  );
  it.each([
    "le matin je pointe",
    "comment déclarer Mehmet Yilmaz",
    "où est la photo de Djibril",
    "crevettes panko au yuzu",
    "le poulet sent mauvais",
    "facture Metro du 12",
  ])("« %s » est bien écrit : rien n'est relu", (q) => expect(heardQuestion(q)).toBeNull());
  // CA17-15 : un nom de famille n'est pas une faute.
  it.each([
    "Le contrat de Mallet",
    "Congé de Paul Mallet",
    "Mallet est malade",
    "le contrat de mallet",
    "Ajouter Menase à la carte",
    "Le client Coupet a payé sa table",
    "Le client Brûlet a payé sa table",
    "le client tombet a payé sa table",
  ])("« %s » : pas d'urgence", (q) => {
    expect(helpEmergency(q)).toBeNull();
    expect(searchHelp(q, gerant).missing ?? "").not.toContain("accident");
  });
  // CA17-16 : des urgences écrites comme on les entend.
  it.each([
    "mon coleg a perdu conéssance",
    "il fé une crise dalergie",
    "elle a mal o ker",
    "la friteuz a pri feu",
    "il a avalé du produi pour le four",
    "il s'étoufe avec un os",
    "sa sen le gaz",
    "un cliant fé un malèze",
    "jme sui coupé",
    "IL S'ÉTOUF",
  ])("« %s » : l'urgence", (q) => expect(helpEmergency(q)).not.toBeNull());
  it("le son d'un mot", () => {
    expect(son("poulé")).toBe(son("poulet"));
    expect(son("cho")).toBe(son("chaud"));
    expect(son("ver")).toBe(son("verre"));
    expect(son("pain")).not.toBe(son("pont"));
  });
});
