import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { JE_PEUX_GERANT, JE_PEUX_SALARIE } from "@/lib/help/je-peux";
import { helpEmergency } from "@/lib/help/urgence";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 267 : « c'est grave si… ? » et « j'ai le droit… ? », la question posée après coup. */
describe("tour 267 : le salarié a fait une erreur, ou demande son droit", () => {
  it.each([
    ["c'est grave si j'ai servi un plat périmé", /Dites-le maintenant/],
    ["j'ai donné un yaourt périmé à un enfant", /Dites-le maintenant/],
    ["c'est grave si j'ai pas lavé mes mains", /Lavez-les tout de suite/],
    ["j'ai oublié de me laver les mains après les toilettes", /Lavez-les tout de suite/],
    ["c'est grave si j'ai mangé du poulet rose", /surveillez deux ou trois jours/],
    ["le client a mangé du poulet cru", /reprenez l'assiette/],
    ["c'est grave si j'ai laissé la porte du frigo ouverte", /notez l'heure/],
    ["c'est grave si j'ai oublié d'éteindre le four", /aille couper/],
    ["c'est grave si j'ai oublié de fermer le gaz", /aille couper/],
    ["c'est grave si je me suis trompé dans l'addition", /corriger la note/],
    ["c'est grave si j'ai rendu trop de monnaie", /N'ajoutez pas votre argent/],
    ["j'ai le droit de m'asseoir", /prévoir un siège/],
    ["j'ai le droit de boire de l'eau pendant le service", /potable/],
    ["j'ai le droit de porter le voile au travail", /règlement intérieur/],
    ["j'ai le droit de parler arabe au travail", /entre collègues/],
    ["j'ai le droit à une tenue", /c'est à lui de la fournir/],
    ["j'ai le droit à un vestiaire", /armoire qui ferme/],
    ["j'ai le droit à des congés après un mois", /2,5 jours par mois/],
    ["j'ai le droit d'être payé quand je suis malade", /Sécurité sociale/],
    ["j'ai le droit d'emmener mon enfant au travail", /Non en cuisine/],
  ])("« %s »", (q, texte) => expect(salarie(q)).toMatch(texte));

  it.each([
    ["je parle pas français", /écrit en français/],
    ["je suis payé quand", /date du virement/],
    ["où est le vestiaire", /où ranger vos affaires/],
    ["je suis enceinte et j'ai mangé du poulet rose", /sage-femme/],
  ])("une question voisine garde sa réponse : « %s »", (q, texte) => expect(salarie(q)).toMatch(texte));

  it.each(["le client allergique a mangé une noix", "ça sent le gaz j'ai oublié de fermer"])(
    "le danger passe avant : « %s »",
    (q) => expect(helpEmergency(q)).not.toBeNull(),
  );
});

describe("tour 267 : le responsable a oublié un papier, ou veut fixer une règle", () => {
  it.each([
    ["c'est grave si j'ai oublié la dpae", /envoyez-la maintenant/],
    ["c'est grave si le contrat n'est pas signé", /2 jours ouvrables/],
    ["c'est grave si je n'ai pas de registre du personnel", /dès le premier salarié/],
    ["c'est grave si je n'ai pas de permis d'exploitation", /vaut dix ans/],
    ["c'est grave si un salarié n'a pas fait la visite médicale", /3 mois/],
    ["c'est grave si j'ai perdu une facture", /un double/],
    ["c'est grave si ma tva est en retard", /Déposez la déclaration/],
    ["c'est grave si j'ouvre sans assurance", /N'ouvrez pas/],
    ["j'ai le droit d'interdire le téléphone", /dites la règle/],
    ["j'ai le droit d'imposer une tenue", /la fournir/],
    ["j'ai le droit de mettre un pourboire obligatoire", /service compris/],
    ["j'ai le droit de publier la photo d'un client", /accord écrit/],
    ["j'ai le droit de garder le fichier clients", /trois ans/],
    ["j'ai le droit de répondre méchamment à un avis", /^Évitez/],
  ])("« %s »", (q, texte) => expect(gerant(q)).toMatch(texte));

  it.each([
    "le contrat de location n'est pas signé",
    "le contrat du photocopieur n'est pas signé",
    "travailler sans assurance maladie",
    "un client a mis un avis méchant comment répondre",
    "ma marge est en négatif",
    "une visite médicale est en retard",
  ])("une question voisine ne reçoit pas la règle : « %s »", (q) => {
    const regles = JE_PEUX_GERANT.map((a) => a.text);
    expect(regles).not.toContain(gerant(q));
  });

  it("les réponses restent courtes", () => {
    for (const a of [...JE_PEUX_SALARIE, ...JE_PEUX_GERANT]) expect(a.text.length, a.text).toBeLessThanOrEqual(265);
  });
});
