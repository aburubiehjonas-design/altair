import { controlesDemandes } from "@/lib/ialtair/controles";
import { describe, expect, it } from "vitest";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { urgenceDemandee } from "@/lib/ialtair/urgences";
import { normaliser } from "@/lib/ialtair/texte";
import { searchPages } from "@/lib/search/pages";
import { administratifEntries } from "@/lib/shell/categories";

const titre = (q: string) => regleSecurite(normaliser(q))?.titre ?? null;

describe("règles de sécurité demandées à IA.LTAIR (C06-238 à C06-240)", () => {
  it.each([
    ["Faut-il un défibrillateur dans un restaurant ?", "Un défibrillateur au restaurant"],
    ["Faut-il une alarme incendie ?", "L'alarme incendie"],
    ["Que contient une trousse de secours ?", "La trousse de secours"],
    ["Combien de secouristes il faut ?", "Les secouristes"],
    ["Combien de personnes max dans mon restaurant ?", "Combien de personnes dans le restaurant"],
    ["C'est quoi un ERP de 5e catégorie ?", "Combien de personnes dans le restaurant"],
    ["La commission de sécurité passe quand dans un petit restaurant ?", "La commission de sécurité"],
    ["Quelles affiches de sécurité obligatoires ?", "Les affichages de sécurité"],
    ["Qui paie les chaussures de sécurité ?", "Chaussures de sécurité et protections"],
    ["Un salarié harcelé que faire ?", "Un harcèlement signalé"],
    ["Produits dangereux où les ranger ?", "Ranger les produits dangereux"],
    ["Un salarié a eu un accident en venant au travail", "Un accident de trajet"],
    ["Qui déclare l'accident d'un intérimaire ?", "Un intérimaire blessé"],
    ["Le salarié est en arrêt après son accident, qui le paie ?", "L'arrêt après un accident du travail"],
    ["J'ai oublié de déclarer un accident", "Un accident pas encore déclaré"],
    ["Faut-il noter une petite coupure ?", "Une petite blessure"],
    ["Que risque-t-on sans DUERP ?", "Sans document unique"],
    ["Dois-je envoyer le DUERP à la médecine du travail ?", "Envoyer le document unique"],
    ["Qui doit faire le DUERP ?", "Faire le document unique"],
  ])("%s", (question, attendu) => {
    expect(titre(question)).toBe(attendu);
  });

  it("« tous les combien » donne le rythme du registre et sa source, jamais « rien n'est noté »", () => {
    const x = regleSecurite(normaliser("Tous les combien vérifier les extincteurs ?"))!;
    expect(x.titre).toBe("Vérification des extincteurs");
    expect(x.texte).toContain("Tous les 12 mois");
    expect(x.texte).toContain("Source :");
    expect(regleSecurite(normaliser("Tous les combien faire un exercice d'évacuation ?"))!.texte).toContain("6 mois");
    expect(titre("Tous les combien ramoner la hotte ?")).toBe("Nettoyage de la hotte et des conduits");
  });

  it.each([
    "Combien de couverts hier ?",
    "Combien de clients hier ?",
    "Combien d'accidents cette année ?",
    "Quand est le prochain contrôle des extincteurs ?",
    "On a un secouriste ?",
    "Où est la trousse de secours ?",
    "Tous les combien nettoyer la hotte ?",
    "Tous les combien changer l'huile ?",
    "Le DUERP est à jour ?",
    "Un client me harcèle au téléphone",
    "Un salarié refuse de porter ses chaussures de sécurité",
    "Combien coûte un défibrillateur ?",
    "Mes coupures de planning à temps partiel",
    "Prix de la javel",
  ])("ne prend pas la place d'une autre réponse : %s", (question) => {
    expect(titre(question)).toBeNull();
  });

  it("un produit avalé est une urgence, même sans son nom", () => {
    expect(urgenceDemandee(normaliser("Quelqu'un a avalé du produit"))?.titre).toBe(
      "Un produit chimique avalé, respiré ou reçu",
    );
  });
});

it.each([
  ["ramonage", "/administratif/securite"],
  ["défibrillateur", "/administratif/securite"],
  ["trousse de secours", "/administratif/securite"],
  ["garantie", "/administratif/pannes"],
])("la recherche propose la page qui suit « %s » (C06-237)", (mot, page) => {
  const cats = [{ code: "administratif", label: "Administratif", icon: "x", entries: administratifEntries(true) }];
  const lu = searchPages(cats as unknown as Parameters<typeof searchPages>[0], mot, () => true);
  expect(lu?.items.map((i) => i.href)).toContain(page);
});

describe("urgences et consignes de l'équipe (C06-279, C06-280)", () => {
  it.each([
    ["Qui appeler en cas de feu ?", "Qui appeler en urgence"],
    ["Quel numéro en cas d'incendie ?", "Qui appeler en urgence"],
    ["Qui appeler en cas de malaise ?", "Qui appeler en urgence"],
    ["Qui appeler si quelqu'un se coupe ?", "Qui appeler en urgence"],
    ["Faut-il appeler le 15 ou le 18 ?", "Qui appeler en urgence"],
    ["Comment utiliser un extincteur ?", "Se servir d'un extincteur"],
    ["Où est le point de rassemblement ?", "Le point de rassemblement"],
    ["Qui dirige l'évacuation ?", "Qui fait quoi pendant une évacuation"],
    ["Comment évacuer une personne en fauteuil roulant ?", "Qui fait quoi pendant une évacuation"],
    ["Où noter des travaux ?", "Ce que contient le registre de sécurité"],
    ["Que doit contenir le registre de sécurité ?", "Ce que contient le registre de sécurité"],
    ["Que faire en cas de coupure ?", "En cas de coupure"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it("laisse les comptes, les coupures de courant et le registre à leur réponse", () => {
    for (const q of [
      "Combien d'accidents ce mois-ci ?",
      "Que faire en cas de coupure de courant ?",
      "Comment noter la vérification d'un extincteur ?",
      "Quel numéro de table a eu un accident ?",
      "Qui appeler en cas de fuite de gaz ?",
      "Qui prévenir en cas d'accident du travail ?",
      "Coup de feu : qui appeler en renfort ?",
    ])
      expect(titre(q) ?? "", q).not.toMatch(/^(?:Qui appeler en urgence|Se servir|En cas de coupure)/);
  });
});

describe("suite des règles de sécurité (C06-313 à C06-316)", () => {
  it.each([
    ["Que faire des réserves du rapport électrique ?", "Une réserve dans un rapport de contrôle"],
    ["Comment lever une réserve ?", "Une réserve dans un rapport de contrôle"],
    ["Qu'est-ce qu'une réserve dans un rapport ?", "Une réserve dans un rapport de contrôle"],
    ["Qui doit avoir la formation incendie ?", "La formation incendie"],
    ["La formation SST coûte combien ?", "Le prix d'une formation à la sécurité"],
    ["Habilitation électrique obligatoire ?", "L'habilitation électrique"],
    ["Faut-il une VMC en cuisine ?", "L'aération de la cuisine"],
    ["Registre de sécurité obligatoire petit restaurant", "Faut-il un registre de sécurité ?"],
    ["Comment contester un accident du travail ?", "Un accident du travail que vous contestez"],
    ["Que faire si un salarié ne rend pas sa tenue ?", "Du matériel non rendu"],
    ["On peut fermer la porte de secours à clé ?", "Fermer une porte de secours"],
    ["Comment vérifier un extincteur soi-même ?", "Des extincteurs présents et vérifiés"],
    ["Amende si pas d'extincteur", "Des extincteurs présents et vérifiés"],
    ["Produits d'entretien danger", "Se servir des produits d'entretien"],
    ["Où sont les fiches de sécurité des produits ?", "Ranger les produits dangereux"],
    ["Où envoyer le DUERP ?", "Envoyer le document unique"],
    ["Faut-il un exercice d'évacuation tous les ans ?", "Exercice d'évacuation"],
    ["Combien d'exercices d'évacuation par an ?", "Exercice d'évacuation"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it.each([
    "Y a-t-il des réserves à lever ?",
    "Ma réserve est pleine, que faire ?",
    "La réserve est sale, que faire ?",
    "C'est quoi la réserve légale ?",
    "Comment ranger la réserve ?",
    "Quelle formation incendie ont suivi les salariés ?",
    "Qui a la formation incendie ?",
    "Qui doit repasser la formation incendie ?",
    "La ventilation est en panne",
    "Combien d'accidents ce mois-ci ?",
    "Le compte rendu de la tenue",
    "Combien de produits d'entretien en stock ?",
    "Combien d'exercices d'évacuation avons-nous faits cette année ?",
  ])("laisse sa réponse à : %s", (q) => expect(titre(q)).toBeNull());

  it("l'état du registre répond aux échéances de sécurité, pas à la sécurité alimentaire", () => {
    for (const q of [
      "Prochaine échéance de sécurité",
      "Que dois-je faire pour la sécurité cette semaine ?",
      "Suis-je en règle pour la sécurité ?",
    ])
      expect(controlesDemandes(normaliser(q)), q).toEqual([]);
    expect(controlesDemandes(normaliser("Combien d'exercices d'évacuation avons-nous faits cette année ?"))).toEqual([
      "exercice_incendie:evacuation",
    ]);
    expect(controlesDemandes(normaliser("Quelles sont les échéances de sécurité alimentaire ?"))).toBeNull();
  });
});

describe("santé au travail, locaux et évacuation (C06-318 à C06-321)", () => {
  it.each([
    ["Droit de retrait", "Le droit de retrait"],
    ["Danger grave et imminent", "Le droit de retrait"],
    ["Visite médicale après accident", "La reprise après un arrêt"],
    ["Reprise après accident du travail", "La reprise après un arrêt"],
    ["Port de charge maximum", "Porter des charges"],
    ["Troubles musculosquelettiques", "Porter des charges"],
    ["Travailleur isolé", "Une personne seule au travail"],
    ["Salarié seul en cuisine le soir", "Une personne seule au travail"],
    ["Bruit en cuisine", "Le bruit au travail"],
    ["Entretien climatisation obligatoire", "Entretenir la chaudière et la climatisation"],
    ["Quand faire l'entretien de la chaudière ?", "Entretenir la chaudière et la climatisation"],
    ["Détecteur de fumée obligatoire restaurant", "Détecteur, couverture anti-feu, extinction automatique"],
    ["Bloc secours ne s'allume plus", "Un éclairage de secours en panne"],
    ["Avis défavorable de la commission que faire", "Un avis défavorable de la commission de sécurité"],
    ["Que faire en cas d'évacuation ?", "Évacuer le restaurant"],
    ["Plan d'évacuation obligatoire ?", "Évacuer le restaurant"],
    ["Qui sont les responsables incendie ?", "Les consignes d'incendie et leurs responsables"],
    ["Numéro médecin du travail", "Joindre le médecin du travail"],
    ["Risques chimiques cuisine", "Se servir des produits d'entretien"],
    ["Ramonage combien de fois", "Nettoyage de la hotte et des conduits"],
    ["Combien de personnes peuvent entrer dans mon restaurant ?", "Combien de personnes dans le restaurant"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it.each([
    "Qui est seul en cuisine demain ?",
    "Un seul salarié en salle ce soir",
    "Mon stagiaire peut-il travailler seul ?",
    "Charges du mois",
    "Les charges de personnel sont lourdes",
    "Combien de personnes ont mangé hier ?",
    "Combien de clients peuvent réserver demain soir ?",
    "Qui revient après son arrêt ?",
    "Prochain entretien de la clim",
    "La clim est en panne",
    "Le voisin se plaint du bruit",
    "La hotte fait du bruit",
    "Commission Uber",
  ])("laisse sa réponse à : %s", (q) => expect(titre(q)).toBeNull());
});

describe("locaux et santé au travail (C06-327 à C06-331)", () => {
  it.each([
    ["Salariée enceinte port de charge", "Une salariée enceinte et les charges"],
    ["Une femme enceinte peut-elle porter des cartons ?", "Une salariée enceinte et les charges"],
    ["Port de charge maximum", "Porter des charges"],
    ["Contrôle légionelle obligatoire ?", "La légionelle"],
    ["Diagnostic amiante obligatoire ?", "L'amiante dans le local"],
    ["Un salarié est déclaré inapte, que faire ?", "Un salarié déclaré inapte"],
    ["Contrôle étanchéité chambre froide", "Le contrôle des fluides de vos appareils froids"],
    ["Contrat de maintenance froid obligatoire ?", "Un contrat d'entretien, obligatoire ou non"],
    ["Peut-on nettoyer la hotte nous-mêmes ?", "Nettoyer la hotte vous-mêmes"],
    ["Caméra de surveillance obligation", "Des caméras dans le restaurant"],
    ["Alcool au travail", "L'alcool pendant le travail"],
    ["Un cuisinier peut boire une bière pendant le service ?", "L'alcool pendant le travail"],
    ["Canicule que faire", "Une canicule au travail"],
    ["Porte automatique contrôle", "Une porte ou un rideau automatique"],
    ["Monte-charge contrôle", "Un monte-charge ou un ascenseur"],
    ["Médecin du travail obligatoire ?", "S'inscrire à la médecine du travail"],
    ["Le salarié peut-il déclarer lui-même son accident ?", "Quand le salarié déclare lui-même l'accident"],
    ["Attestation de vigilance c'est quoi ?", "L'attestation de vigilance"],
    ["Combien de temps garder le registre ?", "Combien de temps garder le registre de sécurité"],
  ])("%s", (q, attendu) => expect(titre(q)).toBe(attendu));

  it("ne conseille jamais un diable à une femme enceinte", () => {
    const x = regleSecurite(normaliser("Ma serveuse est enceinte, peut-elle porter les fûts ?"))!;
    expect(x.texte).toContain("ne lui faites jamais utiliser un diable");
  });

  it.each([
    "Ma serveuse est enceinte, quel congé ?",
    "Table pour une femme enceinte",
    "Les clients boivent plus de bière pendant la canicule ?",
    "Combien de bières vendues ?",
    "Combien de couverts pendant la canicule ?",
    "La porte automatique est bloquée",
    "Quelles attestations de vigilance manquent ?",
    "Combien de temps garder le registre du personnel ?",
    "Prix du contrat d'entretien de la clim",
    "Le monte-charge est en panne",
    "Mon serveur boit pendant le service",
    "Je veux installer des caméras",
  ])("laisse sa réponse à : %s", (q) => expect(titre(q)).toBeNull());
});
