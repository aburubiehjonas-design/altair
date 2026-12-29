import { searchKey } from "@/lib/search/pages";
import type { StatesAsked } from "./etats";

/**
 * Tour 216 : la personne recopie le titre d'une notification ou d'un e-mail d'ALTAIR (« Planning non remis à Paul »).
 * L'aide dit pourquoi elle l'a reçu et quoi faire, avec les mêmes faits que le message lui-même.
 * Règle : une nouvelle notification reçoit sa ligne ici ; `help-tour-216.test.ts` vérifie que le titre existe encore.
 */
export type Notice = {
  /** Morceaux fixes du titre, « … » à la place d'un nom ou d'une date. */ titles: readonly string[];
  label: string;
  text: string;
  guide?: string;
  /** Fichier qui écrit ce titre. */ from: string;
  /** Le titre est aussi une phrase courante : il faut « notification », « e-mail »… ou le titre recopié avec ses deux-points. */
  courant?: true;
};

const S = "src/lib/services/";

/** Notifications qu'un salarié reçoit dans Mon espace. */
export const MY_NOTICES: readonly Notice[] = [
  {
    titles: ["Pensez à pointer"],
    label: "Pensez à pointer",
    text: "Votre service a commencé et ALTAIR n'a pas votre pointage. Pointez maintenant. Si vous ne travaillez pas, prévenez votre responsable.",
    from: `${S}team/missed-clock.ts`,
  },
  {
    titles: ["Votre départ du … n'est pas pointé", "Départ du … non pointé"],
    label: "Départ non pointé",
    text: "Vous avez pointé votre arrivée, mais pas votre départ. Dites l'heure dans Mes heures : votre responsable corrigera.",
    from: `${S}team/missed-out.ts`,
  },
  {
    titles: ["Votre bande d'heures a été corrigée"],
    label: "Votre bande d'heures a été corrigée",
    text: "Votre responsable a changé à la main le total de vos heures en plus ou en moins. Regardez vos heures, et demandez-lui pourquoi si cela vous étonne.",
    guide: "voir-mes-heures",
    from: `${S}team/alertes-salarie.ts`,
  },
  {
    titles: ["Votre solde de congés a été corrigé"],
    label: "Votre solde de congés a été corrigé",
    text: "Votre responsable a changé à la main vos jours de congés restants. Demandez-lui pourquoi si le nouveau chiffre vous étonne.",
    guide: "voir-mes-heures",
    from: `${S}team/alertes-salarie.ts`,
  },
  {
    titles: ["Absences corrigées par votre responsable"],
    label: "Absences corrigées par votre responsable",
    text: "Il a ajouté, changé ou retiré une absence sur un jour passé. Vérifiez vos heures, et parlez-en ensemble si elles vous paraissent fausses.",
    guide: "voir-mes-heures",
    from: `${S}team/alertes-salarie.ts`,
  },
  {
    titles: ["Votre restaurant est maintenant"],
    label: "Votre restaurant est maintenant…",
    text: "Votre responsable a changé votre restaurant : vos prochains services seront au planning du nouveau. Il vous restait des services dans l'ancien ? Demandez-lui s'il faut les faire.",
    guide: "voir-mon-planning",
    from: `${S}team/mutation-alertes.ts`,
  },
  {
    titles: ["Votre bulletin de paie … est disponible"],
    label: "Votre bulletin de paie est disponible",
    text: "Votre fiche de paie vient d'arriver dans vos documents. Vous pouvez l'ouvrir et la garder.",
    guide: "trouver-ma-fiche-de-paie",
    from: `${S}team/payslip-batches.ts`,
  },
  {
    titles: ["Nouveau document dans votre espace"],
    label: "Nouveau document dans votre espace",
    text: "Votre responsable a déposé un document pour vous. Il est dans Documents.",
    from: `${S}team/employee-fichiers.ts`,
  },
  {
    titles: ["Un document que vous aviez envoyé a été supprimé"],
    label: "Un document que vous aviez envoyé a été supprimé",
    text: "Votre responsable l'a retiré de votre dossier. Demandez-lui s'il faut l'envoyer à nouveau.",
    guide: "envoyer-un-papier-a-mon-responsable",
    from: `${S}team/alertes-salarie.ts`,
  },
  {
    titles: ["Rappel : justificatif de transport"],
    label: "Rappel : justificatif de transport",
    text: "Il manque toujours pour ce mois. Déposez-le en photo ou en PDF pour être remboursé sur votre paie.",
    guide: "envoyer-mon-justificatif-de-transport",
    from: `${S}team/transport-relances.ts`,
  },
  {
    titles: ["Vos accès ont changé"],
    label: "Vos accès ont changé",
    text: "Votre responsable a ajouté ou retiré des pages que vous pouvez ouvrir. La notification dit lesquelles.",
    from: `${S}team/employee-acces.ts`,
  },
  {
    titles: ["Votre espace ALTAIR ferme"],
    label: "Votre espace ALTAIR ferme",
    text: "Votre restaurant ferme son compte. Avant ce jour-là, téléchargez les fiches de paie et les documents que vous voulez garder : ils seront effacés.",
    guide: "trouver-ma-fiche-de-paie",
    from: `${S}account/account-closure-suites.ts`,
  },
  {
    titles: ["Planning retiré"],
    label: "Planning retiré",
    text: "Le planning de cette semaine est en cours de correction. Les horaires reçus avant ne comptent plus : attendez la nouvelle version, ou demandez à votre responsable.",
    guide: "voir-mon-planning",
    from: "src/lib/mail/messages.ts",
  },
  {
    titles: ["Nouvelle connexion à votre compte"],
    label: "Nouvelle connexion à votre compte",
    text: "Votre compte vient d'être ouvert sur un appareil jamais utilisé. C'était vous ? Il n'y a rien à faire. Sinon, changez tout de suite votre mot de passe : les autres connexions se ferment.",
    guide: "changer-mon-mot-de-passe",
    from: `${S}account/login-devices.ts`,
  },
  {
    titles: ["Nombreux essais de mot de passe", "Essais de mot de passe sur votre compte"],
    label: "Essais de mot de passe sur votre compte",
    text: "Quelqu'un a tapé beaucoup de mots de passe faux. Votre compte reste ouvert sur vos appareils habituels. Si ce n'était pas vous, changez votre mot de passe.",
    guide: "changer-mon-mot-de-passe",
    from: `${S}account/security-alerts.ts`,
  },
  {
    titles: ["Vos alertes ALTAIR n'arrivent plus sur votre appareil"],
    label: "Vos alertes n'arrivent plus sur votre appareil",
    text: "Votre téléphone ne reçoit plus les notifications. Ouvrez ALTAIR sur ce téléphone, puis Notifications, et activez-les de nouveau.",
    guide: "etre-prevenu-sur-mon-telephone",
    from: `${S}core/telephone-perdu.ts`,
  },
  {
    titles: ["Vos e-mails d'ALTAIR n'arrivent pas"],
    label: "Vos e-mails d'ALTAIR n'arrivent pas",
    text: "L'adresse e-mail de votre compte est refusée, souvent à cause d'une faute de frappe. Corrigez-la dans votre profil.",
    from: `${S}core/mail-retours.ts`,
  },
];

/** Notifications des responsables, en plus de celles du salarié qu'ils sont parfois. */
const MANAGER: readonly Notice[] = [
  {
    titles: ["Oubli de pointage", "Oublis de pointage"],
    label: "Oubli de pointage",
    text: "Un salarié prévu au planning n'a pas pointé après le début de son service. Il a reçu un rappel. Il est là ? Ajoutez son heure. Il n'est pas venu ? Notez son absence.",
    guide: "corriger-un-pointage",
    from: `${S}team/missed-clock.ts`,
    courant: true,
  },
  {
    titles: ["indique … son départ", "indique … sa reprise après la pause"],
    label: "Un salarié indique son heure",
    text: "Il avait oublié de pointer et vous donne l'heure lui-même. Si elle est juste, ouvrez la notification et ajoutez-la : rien ne compte sans vous.",
    guide: "corriger-un-pointage",
    from: `${S}team/tell-missing-out.ts`,
  },
  {
    titles: ["Planning non remis"],
    label: "Planning non remis",
    text: "L'e-mail du planning n'est pas arrivé chez ce salarié. Corrigez l'adresse sur sa fiche : les horaires publiés y repartent aussitôt.",
    guide: "changer-les-infos-dun-salarie",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Planning modifié … pas prévenu", "Planning modifié … pas prévenus"],
    label: "Planning modifié, salariés pas prévenus",
    text: "Des horaires déjà publiés ont changé, mais ces salariés ne le savent pas encore. Prévenez-les, ou publiez de nouveau la semaine.",
    guide: "publier-le-planning",
    from: `${S}team/planning-notices.ts`,
  },
  {
    titles: ["a changé ses coordonnées"],
    label: "Un salarié a changé ses coordonnées",
    text: "Il a modifié lui-même son téléphone, son adresse ou son contact d'urgence. Sa fiche est déjà à jour : il n'y a rien à faire.",
    from: `${S}team/employee-space.ts`,
  },
  {
    titles: ["a changé ses disponibilités"],
    label: "Un salarié a changé ses disponibilités",
    text: "Les jours où il peut travailler ont changé. Regardez-les avant de faire le prochain planning.",
    guide: "faire-le-planning",
    from: `${S}team/employee-file.ts`,
  },
  {
    titles: ["a complété sa fiche"],
    label: "Un salarié a complété sa fiche",
    text: "Il a ajouté des informations : naissance, adresse, sécurité sociale ou IBAN. Vérifiez-les sur sa fiche.",
    guide: "changer-les-infos-dun-salarie",
    from: `${S}account/onboarding.ts`,
  },
  {
    titles: ["demande une correction"],
    label: "Un salarié demande une correction",
    text: "Une information de sa fiche est fausse et il ne peut pas la changer lui-même. Corrigez-la sur sa fiche.",
    guide: "changer-les-infos-dun-salarie",
    from: `${S}team/employee-demandes.ts`,
    courant: true,
  },
  {
    titles: ["Signature refusée par"],
    label: "Signature refusée",
    text: "Le salarié a refusé de signer ce document. Parlez-en avec lui, corrigez le document si besoin, puis renvoyez-le.",
    guide: "faire-signer-un-contrat",
    from: `${S}team/signatures-signataire.ts`,
  },
  {
    titles: ["Document à signer non remis"],
    label: "Document à signer non remis",
    text: "L'e-mail avec le document n'est pas arrivé. Corrigez l'adresse sur la fiche du salarié, le document y repart. Si elle est juste, renvoyez le document.",
    guide: "relancer-une-signature",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Document non signé … à temps", "documents non signés … à temps"],
    label: "Document non signé à temps",
    text: "Le lien envoyé a expiré : le salarié ne peut plus signer. Renvoyez le document depuis sa fiche, ou annulez la demande.",
    guide: "relancer-une-signature",
    from: `${S}team/signatures-rappels.ts`,
  },
  {
    titles: ["Justificatif de transport déposé"],
    label: "Justificatif de transport déposé",
    text: "Un salarié a envoyé sa carte de transport. Regardez-la, puis validez-la pour qu'elle compte dans son remboursement.",
    guide: "suivre-les-navigo",
    from: `${S}team/transport-salarie.ts`,
  },
  {
    titles: ["Commande récurrente prête à relire"],
    label: "Commande récurrente prête à relire",
    text: "ALTAIR a préparé votre commande habituelle. Relisez les quantités, puis validez-la : rien ne part au fournisseur sans vous.",
    guide: "programmer-une-commande-habituelle",
    from: `${S}purchasing/order-templates.ts`,
  },
  {
    titles: ["Commande récurrente non préparée"],
    label: "Commande récurrente non préparée",
    text: "La personne qui l'avait créée ne commande plus pour ce restaurant. Ouvrez cette commande récurrente et enregistrez-la : elle passe à votre nom.",
    guide: "programmer-une-commande-habituelle",
    from: `${S}purchasing/order-templates.ts`,
  },
  {
    titles: ["Mercuriale reçue d'un expéditeur inconnu"],
    label: "Mercuriale reçue d'un expéditeur inconnu",
    text: "Une liste de prix est arrivée d'une adresse qu'ALTAIR ne connaît pas. Aucun prix n'a changé. Ajoutez cette adresse sur la fiche du bon fournisseur.",
    guide: "recevoir-les-prix-par-email",
    from: `${S}purchasing/price-list-inbox-traitement.ts`,
  },
  {
    titles: ["Mercuriale reçue non appliquée"],
    label: "Mercuriale reçue non appliquée",
    text: "La liste de prix est arrivée, mais ALTAIR n'a pas pu la lire. Aucun prix n'a changé : ouvrez-la pour voir pourquoi.",
    guide: "recevoir-les-prix-par-email",
    from: `${S}purchasing/price-list-inbox-traitement.ts`,
  },
  {
    titles: ["Bon de livraison … écart", "Bon de livraison … écarts"],
    label: "Bon de livraison avec un écart",
    text: "Ce que le fournisseur a écrit sur le bon ne correspond pas à votre commande : quantité, prix ou produit. Ouvrez la commande pour voir les lignes.",
    guide: "reclamer-un-ecart-au-fournisseur",
    from: `${S}purchasing/supplier-control.ts`,
    courant: true,
  },
  {
    titles: ["a répondu à la demande de prix"],
    label: "Un fournisseur a répondu à la demande de prix",
    text: "Ses prix sont arrivés et le comparatif est à jour. Ouvrez la demande pour comparer et choisir.",
    guide: "negocier-un-prix",
    from: `${S}purchasing/price-requests-reponses.ts`,
  },
  {
    titles: ["Demande d'avoir … non remise"],
    label: "Demande d'avoir non remise",
    text: "L'e-mail n'est pas arrivé chez le fournisseur : il ne sait pas que vous attendez un avoir. Corrigez son adresse, puis relancez-le.",
    guide: "changer-la-fiche-dun-fournisseur",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Commande … non remise"],
    label: "Commande non remise",
    text: "Le fournisseur n'a pas reçu votre commande. Appelez-le tout de suite, puis corrigez son adresse e-mail sur sa fiche.",
    guide: "changer-la-fiche-dun-fournisseur",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Livraison en retard", "livraisons en retard"],
    label: "Livraison en retard",
    text: "Le jour prévu est passé et la livraison n'est pas notée dans ALTAIR. Elle est arrivée ? Enregistrez-la. Sinon, appelez le fournisseur.",
    guide: "recevoir-une-livraison",
    from: `${S}purchasing/delivery-alerts.ts`,
    courant: true,
  },
  {
    titles: ["Réservation annulée par le client"],
    label: "Réservation annulée par le client",
    text: "Le client a annulé lui-même depuis son e-mail. Ses tables sont déjà libérées : il n'y a rien à faire.",
    from: `${S}reservations/reservation-self-service.ts`,
  },
  {
    titles: ["Page de réservation coupée"],
    label: "Page de réservation coupée",
    text: "La personne qui l'avait ouverte n'a plus l'accès nécessaire : vos clients ne peuvent plus réserver en ligne. Enregistrez de nouveau les réglages pour la rouvrir.",
    guide: "prendre-des-reservations-en-ligne",
    from: `${S}reservations/online-booking.ts`,
  },
  {
    titles: ["Google : accès retiré"],
    label: "Google : accès retiré",
    text: "Google ne laisse plus ALTAIR entrer. Les avis ne sont plus lus, vos réponses et vos actualités ne partent plus. Reliez à nouveau votre compte Google.",
    guide: "relier-google-et-les-reseaux",
    from: `${S}marketing/google-connection.ts`,
  },
  {
    titles: ["Instagram / Facebook : accès retiré"],
    label: "Instagram / Facebook : accès retiré",
    text: "Plus rien ne se publie. Les publications prévues attendent un jour, puis ne partent plus. Reliez de nouveau la page.",
    guide: "relier-google-et-les-reseaux",
    from: `${S}marketing/social-acces.ts`,
  },
  {
    titles: ["les avis ne sont plus lus"],
    label: "Google : les avis ne sont plus lus",
    text: "ALTAIR n'arrive plus à lire vos avis Google. La notification dit pourquoi ; ouvrez Connexions pour réparer.",
    guide: "reparer-une-connexion",
    from: `${S}marketing/google-business.ts`,
  },
  {
    titles: ["Avis … transmis"],
    label: "Avis transmis",
    text: "Un collègue vous confie cet avis : c'est à vous d'y répondre.",
    guide: "repondre-a-un-avis",
    from: `${S}marketing/reputation-attribution.ts`,
    courant: true,
  },
  {
    titles: ["vous n'avez plus à y répondre"],
    label: "Avis : vous n'avez plus à y répondre",
    text: "Un collègue s'en occupe, ou la transmission a été retirée. Il n'y a rien à faire.",
    from: `${S}marketing/reputation-attribution.ts`,
  },
  {
    titles: ["Réponse automatique bloquée"],
    label: "Réponse automatique bloquée",
    text: "La réponse préparée contient un mot que vous avez interdit. Rien n'a été publié : corrigez le brouillon, puis publiez-le.",
    guide: "repondre-a-un-avis",
    from: `${S}marketing/avis-auto-publication.ts`,
  },
  {
    titles: ["Publication automatique des avis en pause"],
    label: "Publication automatique des avis en pause",
    text: "ALTAIR ne répond plus tout seul aux avis. La notification dit pourquoi. Relisez vos réglages, puis remettez-la en marche.",
    guide: "automatiser-les-reponses-aux-avis",
    from: `${S}marketing/avis-auto-publication.ts`,
  },
  {
    titles: ["actualité Google à valider", "actualités Google à valider"],
    label: "Actualité Google à valider",
    text: "ALTAIR l'a préparée, elle n'est pas encore en ligne. Relisez-la, changez ce que vous voulez, puis validez ou écartez.",
    guide: "corriger-une-actualite-avant-envoi",
    from: `${S}marketing/google-posts-brouillons.ts`,
  },
  {
    titles: ["Publication retenue avant son envoi"],
    label: "Publication retenue avant son envoi",
    text: "ALTAIR a trouvé un problème au moment de publier. Rien n'est parti. La notification dit lequel : corrigez, puis validez de nouveau.",
    guide: "valider-une-publication",
    from: `${S}marketing/social-envoi.ts`,
  },
  {
    titles: ["Publication non parue à temps", "publications non parues à temps"],
    label: "Publication non parue à temps",
    text: "L'heure prévue est passée depuis plus d'un jour : ALTAIR ne publie pas en retard. Regardez d'abord sur le réseau si elle est en ligne, puis changez la date ou demandez un nouvel essai.",
    guide: "relancer-une-publication",
    from: `${S}marketing/social-envoi.ts`,
  },
  {
    titles: ["C'est l'heure de publier"],
    label: "C'est l'heure de publier",
    text: "Votre publication Xiaohongshu est prête. ALTAIR ne peut pas la mettre en ligne à votre place : ouvrez-la et publiez-la depuis votre téléphone.",
    guide: "envoyer-sa-publication-xiaohongshu",
    from: `${S}marketing/xiaohongshu-auto.ts`,
  },
  {
    titles: ["Publicité Meta … budget"],
    label: "Publicité Meta : budget du mois",
    text: "Vous avez dépensé au moins 80 % du budget fixé pour le mois, ou tout le budget. ALTAIR n'arrête pas vos publicités : pour les réduire, passez par Meta.",
    guide: "surveiller-son-budget-publicite",
    from: `${S}marketing/ads.ts`,
  },
  {
    titles: ["Devis à valider"],
    label: "Devis à valider",
    text: "Un réparateur propose un prix pour une panne. Ouvrez la panne, lisez le devis, puis acceptez-le ou refusez-le.",
    guide: "refuser-un-devis-de-reparation",
    from: `${S}compliance/maintenance-devis.ts`,
    courant: true,
  },
  {
    titles: ["Panne rouverte"],
    label: "Panne rouverte",
    text: "L'appareil avait été noté réparé, mais le problème est revenu. Ouvrez la panne et rappelez le réparateur.",
    guide: "suivre-une-panne",
    from: `${S}compliance/maintenance-etat.ts`,
  },
  {
    titles: ["hors plage"],
    label: "Température hors plage",
    text: "Un frigo ou un congélateur est trop chaud ou trop froid. Vérifiez la porte et l'appareil, contrôlez les produits, puis notez ce que vous avez fait.",
    guide: "reagir-apres-une-coupure-de-froid",
    from: `${S}haccp/haccp-temperatures.ts`,
  },
  {
    titles: ["la sonde n'envoie plus de mesure", "sondes n'envoient plus de mesure"],
    label: "La sonde n'envoie plus de mesure",
    text: "ALTAIR ne reçoit plus la température. Vérifiez que le frigo est allumé, puis la pile et le réseau de la sonde. En attendant, relevez les températures à la main.",
    guide: "relever-les-temperatures",
    from: `${S}haccp/haccp-corrective-auto.ts`,
  },
  {
    titles: ["produit rappelé"],
    label: "Produit rappelé",
    text: "Un produit que vous achetez, ou qui lui ressemble, est rappelé par son fabricant. Mettez-le de côté, comparez la marque et le lot, puis notez votre réponse.",
    guide: "verifier-les-rappels-de-produits",
    from: `${S}haccp/product-recalls.ts`,
    courant: true,
  },
  {
    titles: ["nuisibles signalés"],
    label: "Nuisibles signalés",
    text: "Quelqu'un a noté des traces de rongeurs ou d'insectes. Regardez l'endroit, protégez la nourriture et appelez votre prestataire.",
    guide: "suivre-les-nuisibles",
    from: `${S}haccp/pest-control.ts`,
  },
  {
    titles: ["Écart à valider"],
    label: "Écart à valider",
    text: "Un membre de l'équipe a noté un problème d'hygiène et ce qu'il a fait. Lisez sa réponse, puis validez-la ou refusez-la.",
    guide: "traiter-une-action-corrective",
    from: `${S}haccp/haccp-corrective.ts`,
  },
  {
    titles: ["une partie des données n'est plus lue"],
    label: "Pennylane : une partie des données n'est plus lue",
    text: "Le reste continue. Il manque souvent un droit sur la clé Pennylane : la page Pennylane dit lequel.",
    guide: "remplacer-la-cle-pennylane",
    from: `${S}core/connexions-coupees.ts`,
  },
  {
    titles: ["clôture incomplète", "clôtures incomplètes"],
    label: "Caisse Cashpad : clôture incomplète",
    text: "Des tickets manquent : le chiffre d'affaires affiché est trop bas. La page Caisse dit pourquoi.",
    guide: "comprendre-un-ecart-avec-la-caisse",
    from: `${S}core/connexions-coupees.ts`,
  },
  {
    titles: ["Boîte d'envoi changée"],
    label: "Boîte d'envoi changée",
    text: "Les e-mails du restaurant partent maintenant d'une autre adresse Gmail. Personne chez vous ne l'a demandé ? Déliez cette boîte dans Connexions, puis changez votre mot de passe.",
    guide: "arreter-les-envois-depuis-votre-boite",
    from: `${S}account/connect.ts`,
  },
  {
    titles: ["Des e-mails ne sont jamais partis"],
    label: "Des e-mails ne sont jamais partis",
    text: "Ils ont attendu trop longtemps et ALTAIR a arrêté d'essayer. Prévenez ces personnes autrement, ou refaites l'envoi.",
    guide: "savoir-si-un-email-est-parti",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Accès de direction donné"],
    label: "Accès de direction donné",
    text: "Cette personne a maintenant des droits étendus sur votre compte. Ce n'était pas voulu ? Retirez cet accès dans Équipe et accès, puis changez votre mot de passe.",
    guide: "retirer-un-acces",
    from: `${S}account/members-commun.ts`,
  },
  {
    titles: ["Nouvel appareil relié"],
    label: "Nouvel appareil relié",
    text: "Une tablette ou un téléphone s'ouvre maintenant sans mot de passe. Personne chez vous ne l'a ajouté ? Retirez-le, puis changez votre mot de passe.",
    guide: "deconnecter-un-appareil-perdu",
    from: `${S}account/tablets.ts`,
  },
  {
    titles: ["contrôle de la nuit en échec"],
    label: "Journal d'audit : contrôle de la nuit en échec",
    text: "Chaque nuit, ALTAIR vérifie que personne n'a modifié l'historique. Cette fois, une ligne ne correspond pas. Écrivez tout de suite à l'équipe ALTAIR.",
    guide: "verifier-le-journal",
    from: `${S}core/audit-chain.ts`,
  },
  {
    titles: ["Accès à retirer"],
    label: "Accès à retirer",
    text: "Ce salarié est parti, mais il peut encore ouvrir ALTAIR. Retirez son accès dans Équipe et accès.",
    guide: "retirer-un-acces",
    from: `${S}team/employee-exit.ts`,
  },
  {
    titles: ["Archive complète du compte téléchargée"],
    label: "Archive complète du compte téléchargée",
    text: "Quelqu'un a téléchargé toutes les données du restaurant, salariés et paie compris. Si ce n'était pas vous, changez votre mot de passe.",
    guide: "changer-son-mot-de-passe",
    from: `${S}account/organization-export.ts`,
  },
  {
    titles: ["Invitation non remise"],
    label: "Invitation non remise",
    text: "L'e-mail d'invitation n'est pas arrivé. Vérifiez l'adresse, puis renvoyez l'invitation.",
    guide: "renvoyer-une-invitation",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Dossier de contrôle non reçu"],
    label: "Dossier de contrôle non reçu par le contrôleur",
    text: "L'e-mail envoyé au contrôleur n'est pas arrivé. Donnez-lui un nouvel accès, ou montrez-lui le QR code.",
    guide: "donner-un-acces-au-controleur",
    from: `${S}core/mail-retours.ts`,
  },
  {
    titles: ["Fermeture du compte prévue"],
    label: "Fermeture du compte prévue",
    text: "Quelqu'un a demandé la fermeture : toutes les données seront effacées ce jour-là. Ce n'est pas voulu ? Annulez dans Mon compte, puis changez votre mot de passe.",
    guide: "fermer-son-compte",
    from: `${S}account/account-closure.ts`,
  },
];

/** Le propriétaire est parfois aussi salarié : ses propres rappels sont compris, avec les guides de son espace à lui. */
const FOR_MANAGER: Readonly<Record<string, string>> = {
  "changer-mon-mot-de-passe": "changer-son-mot-de-passe",
  "etre-prevenu-sur-mon-telephone": "choisir-ses-notifications",
};
export const NOTICES: readonly Notice[] = [
  ...MANAGER,
  ...MY_NOTICES.map((n) => ({ ...n, guide: n.guide && FOR_MANAGER[n.guide] })),
];

/** Le titre est-il recopié dans la question ? Ses morceaux fixes, dans l'ordre. */
function quotes(asked: string, title: string): boolean {
  let at = 0;
  for (const part of title.split("…")) {
    const key = ` ${searchKey(part).trim()} `;
    const found = asked.indexOf(key, at);
    if (found < 0) return false;
    at = found + key.length - 1;
  }
  return true;
}

const RECEIVED =
  / (?:notif\w*|alerte|e mail|email|mail|message|recu|recue|recoi\w*|cloche|sonne|veut dire|signifie|pourquoi|c est quoi) /;

/** Ce que veut dire la notification recopiée, et quoi faire ; `null` si la question parle d'autre chose. */
export function noticeAsked(written: string, notices: readonly Notice[] = NOTICES): StatesAsked | null {
  const asked = ` ${searchKey(written)} `;
  if (/^ (?:comment|je veu[tx]?|ou) /.test(asked)) return null;
  const pasted = written.includes(":") || RECEIVED.test(asked);
  const n = notices.find((x) => (pasted || !x.courant) && x.titles.some((t) => quotes(asked, t)));
  if (!n) return null;
  return {
    label: n.label,
    placed: true,
    list: [{ label: n.label, where: "Notification ou e-mail d'ALTAIR", text: n.text, guide: n.guide, from: n.from }],
  };
}
