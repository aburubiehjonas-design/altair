import { expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { HELP_QUESTION_MAX } from "@/lib/help/question-max";
import { sansPolitesse } from "@/lib/help/sms";
import { helpEmergency } from "@/lib/help/urgence";

const tous = guidesFor({ can: () => true, open: () => true });
const chef = (q: string) => searchHelp(q, tous);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

it.each([
  ["bonjour, je voudrais savoir comment ajouter un frigo s'il vous plaît merci d'avance", "comment ajouter un frigo"],
  ["excusez-moi de vous déranger mais mon imprimante est en panne", "mon imprimante est en panne"],
  ["bonjour madame est-ce que vous pouvez me dire où est ma fiche de paie", "où est ma fiche de paie"],
  // Rien d'autre qu'une formule : on n'y touche pas.
  ["bonjour", "bonjour"],
  ["merci beaucoup", "merci beaucoup"],
  ["vous pouvez m'expliquer", "vous pouvez m'expliquer"],
  // Un client et un prénom ne sont pas des formules.
  ["un monsieur est tombé", "un monsieur est tombé"],
  ["ben est malade", "ben est malade"],
])("politesse : « %s »", (q, reste) => expect(sansPolitesse(q)).toBe(reste));

it.each([
  [
    "allo oui bonjour c'est le restaurant voilà on a un client à la table quatre qui est en train de s'étouffer avec un morceau de viande",
    "Une personne s'étouffe",
  ],
  [
    "bonjour je viens de me brûler le bras avec l'huile de la friteuse et mon responsable n'est pas là qu'est ce que je dois faire",
    "Une brûlure",
  ],
  [
    "bonjour monsieur mon collègue est par terre dans la réserve il ne répond pas quand je lui parle et il est tout blanc",
    "Une personne ne réagit plus",
  ],
])("une urgence racontée : « %s »", (q, titre) => {
  // Le mot important arrive après le centième signe : l'ancienne case le coupait.
  expect(q.length).toBeGreaterThan(100);
  expect(q.length).toBeLessThan(HELP_QUESTION_MAX);
  expect(helpEmergency(q)?.title).toBe(titre);
});

it.each([
  ["comment ajouter un frigo et comment imprimer une étiquette", ["ajouter-un-frigo", "imprimer-une-etiquette-dlc"]],
  [
    "je veux faire mon inventaire et aussi envoyer les heures au comptable",
    ["faire-un-inventaire", "envoyer-la-paie-a-la-comptable"],
  ],
])("deux questions : « %s »", (q, slugs) => {
  const hits = chef(q);
  expect(hits.guides.slice(0, 2).map((g) => g.slug)).toEqual(slugs);
  expect(hits.sure).toBe(2);
});

it.each([
  [
    "bonjour, je voudrais savoir comment je peux faire pour ajouter un nouveau salarié qui commence lundi matin merci beaucoup",
    "ajouter-un-salarie",
  ],
  [
    "bonjour est ce que vous pouvez me dire combien j'ai gagné le mois dernier s'il vous plait merci d'avance bonne journée",
    "savoir-si-je-gagne-de-largent",
  ],
  [
    "j'ai un salarié qui est tombé malade hier et qui m'a envoyé son arrêt de travail par sms comment je l'enregistre",
    "poser-une-absence",
  ],
  ["j'ai changé de comptable et je voudrais que le nouveau reçoive les papiers tous les mois", "inviter-un-collegue"],
  [
    "le chef est parti sans donner son préavis et il a gardé les clés du restaurant qu'est ce que je peux faire",
    "enregistrer-un-depart",
  ],
])("gérant : « %s »", (q, slug) => expect(chef(q).guides[0]?.slug).toBe(slug));

it.each([
  [
    "bonjour je suis serveuse depuis deux semaines et je voudrais savoir où je peux voir mes horaires de la semaine prochaine s'il vous plait",
    "voir-mon-planning",
  ],
  ["mon chef m'a dit que je devais signer mes heures avant vendredi mais je ne trouve pas où", "signer-mes-heures"],
  [
    "je travaille dans deux restaurants et je ne vois que le planning du premier comment je peux voir l'autre",
    "passer-a-mon-autre-employeur",
  ],
])("salarié : « %s »", (q, slug) => expect(salarie(q).guides[0]?.slug).toBe(slug));

it("une question de la longueur permise reste rapide à lire", () => {
  const q = "je voudrais savoir comment retrouver la facture du boucher et puis ".repeat(8).slice(0, HELP_QUESTION_MAX);
  chef(q);
  const t = performance.now();
  chef(q);
  helpEmergency(q);
  expect(performance.now() - t).toBeLessThan(1_500);
});
