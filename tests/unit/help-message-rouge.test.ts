import { describe, expect, it } from "vitest";
import { redMessage } from "@/lib/help/message-rouge";
import { knownRule } from "@/lib/help/regle-connue";
import { helpEmergency } from "@/lib/help/urgence";
import { enToutesLettres } from "@/lib/help/sms";

describe("aide : un message rouge recopié (tour 164)", () => {
  // Phrases relevées telles quelles dans src/lib/services.
  it.each([
    ["Cette réservation vient d'être modifiée : rechargez la page avant de réessayer.", "Cela a changé"],
    ["Votre compte n'est relié à aucune fiche salarié.", "Votre compte et votre fiche"],
    ["Pennylane n'est pas connecté pour cet établissement.", "Un compte extérieur"],
    ["Trop d'essais : réessayez dans quelques minutes.", "Trop de demandes"],
    ["Fichier trop volumineux (2 Mo au plus).", "Le fichier"],
    ["Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.", "C'est trop vieux"],
    ["Seul le propriétaire transfère la direction.", "Ce geste revient"],
    ["La date de livraison souhaitée est déjà passée.", "La date"],
    ["Prix illisible (ex. 1 250,50).", "Ce qui est écrit"],
    ["Indiquez pourquoi ce devis est retiré.", "Il manque"],
    ["Prénom et nom du client obligatoires.", "Il manque"],
    ["Ce passage est déjà signé.", "C'est déjà fait"],
    ["Cette liste de contrôle est archivée.", "C'est rangé"],
    ["Bon de livraison introuvable.", "ne le trouve pas"],
    ["Un fournisseur porte déjà ce nom.", "déjà un pareil"],
    ["Motif : 500 caractères au plus.", "trop long"],
    ["Cette publication n'est plus modifiable.", "trop tard"],
    ["Supprimez d'abord l'avenant qui suit ce contrat.", "Une étape"],
    ["Erreur technique : rien n'a été enregistré. Réessayez dans un instant.", "ne vient pas de vous"],
    ["Les deux mots de passe ne correspondent pas.", "deux mots de passe"],
    ["Votre rôle ne permet pas de régler les horaires.", "Ce geste revient"],
  ])("« %s » → %s", (q, titre) => {
    expect(redMessage(q)?.titre).toContain(titre);
    expect(knownRule(q)?.titre).toContain(titre);
  });
  it.each([
    "comment supprimer une date dépassée",
    "formation haccp obligatoire",
    "imprimer mes affiches obligatoires",
    "je ne peux pas signer mon contrat",
    "la livraison est en retard",
    "cette facture est déjà payée",
    "le frigo est en panne",
    "position introuvable",
    "le loyer apparaît deux fois",
    "ma fiche de paie est introuvable",
  ])("« %s » reste une question", (q) => expect(redMessage(q)).toBeNull());
});

describe("aide : raccourcis du téléphone (tour 168)", () => {
  it.each([
    ["c koi un avoir", "c'est quoi un avoir"],
    ["sa ve dir quoi en atente", "ça veut dire quoi en attente"],
    ["jarive pas a pointé", "j'arrive pas a pointé"],
    ["g perdu mon mdp", "j'ai perdu mon mot de passe"],
    ["combien jai en banke", "combien j'ai en banque"],
    ["fer la dpae", "faire la dpae"],
    ["un poids de 200 g de beurre", "un poids de 200 g de beurre"],
    ["la porte en fer", "la porte en fer"],
  ])("« %s »", (q, lu) => expect(enToutesLettres(q)).toBe(lu));
});

describe("aide : une urgence tapée d'une main (tour 168)", () => {
  it.each([
    ["jme sui coupé", "Une coupure"],
    ["un clien respir plu", "ne réagit plus"],
    ["ya le feu", "Un feu"],
    ["ya une bagare", "violente"],
    ["il y a un voleur", "violente"],
    ["jen peu plu de vivre", "Parler à quelqu'un"],
    ["j'en ai marre de la vie", "Parler à quelqu'un"],
    ["le chef c brulé", "blessée"],
  ])("« %s »", (q, titre) => expect(helpEmergency(q)?.title).toContain(titre));
  it.each(["j'en peux plus de ce fournisseur", "le vin est volé", "c'est quoi un avoir"])(
    "« %s » n'en est pas une",
    (q) => expect(helpEmergency(q)).toBeNull(),
  );
});
