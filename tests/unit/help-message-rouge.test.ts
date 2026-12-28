import { describe, expect, it } from "vitest";
import { redMessage } from "@/lib/help/message-rouge";
import { knownRule } from "@/lib/help/regle-connue";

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
  ])("« %s » reste une question", (q) => expect(redMessage(q)).toBeNull());
});
