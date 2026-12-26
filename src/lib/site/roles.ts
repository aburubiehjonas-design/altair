/**
 * Métiers du site public (« Quel est votre métier ? »). À part du catalogue (v0.686) : l'explorateur des métiers est un
 * composant client, il emporte ces seuls textes au lieu des 40 Ko du catalogue, et ils ne sont plus recopiés dans le HTML.
 */
import type { ModuleSlug, Shot } from "./catalog";
import { frDeep } from "./typo";

export type RoleGroup = "Direction" | "Salle et cuisine" | "Gestion" | "Groupe";
export interface SiteRole {
  id: string;
  label: string;
  group: RoleGroup;
  headline: string;
  /** L'écran que ce métier ouvre le plus : capture d'ordinateur, ou de téléphone (« -m ») pour l'application salarié. */
  shot: Shot;
  /** Ce que le métier fait concrètement dans ALTAIR, avec le module concerné. */
  day: { module: ModuleSlug; text: string }[];
}

export const ROLES: SiteRole[] = frDeep<SiteRole[]>([
  {
    id: "patron",
    label: "Patron de restaurant",
    group: "Direction",
    headline: "Vous gardez la main sur tout, sans tout faire vous-même.",
    shot: {
      src: "/site/planning-d.webp",
      alt: "Planning de la semaine dans ALTAIR : shifts par salarié, cuisine et salle",
    },
    day: [
      {
        module: "rh-planning",
        text: "Vous publiez le planning de la semaine et suivez les heures réellement pointées.",
      },
      { module: "haccp", text: "Vous voyez d'un coup d'œil si les relevés du jour sont faits." },
      { module: "achats", text: "Vous validez les commandes et gardez une trace de chaque livraison." },
      { module: "marketing", text: "Vous répondez à vos avis Google et retrouvez vos menus dans Mes fichiers." },
    ],
  },
  {
    id: "gerant",
    label: "Gérant",
    group: "Direction",
    headline: "Un seul outil à ouvrir le matin.",
    shot: { src: "/site/rh-d.webp", alt: "RH à faire : contrats, congés et visites médicales à surveiller" },
    day: [
      { module: "haccp", text: "Les tâches d'hygiène en retard apparaissent en rouge." },
      { module: "rh-planning", text: "Les absences, les congés et les contrats à surveiller sont listés pour vous." },
      { module: "achats", text: "Les livraisons attendues et les demandes d'avoir sont au même endroit." },
      { module: "administratif", text: "Un contrôleur arrive ? Son dossier est prêt, à montrer par QR code." },
    ],
  },
  {
    id: "dg",
    label: "Directeur général",
    group: "Direction",
    headline: "La structure du groupe, et qui a accès à quoi.",
    shot: {
      src: "/site/administration-d.webp",
      alt: "Mes restaurants dans ALTAIR : établissements, sociétés et participations",
    },
    day: [
      { module: "multi-etablissements", text: "Sociétés, participations et établissements dans un seul compte." },
      { module: "multi-etablissements", text: "Un rôle par module et par établissement pour chaque membre." },
      { module: "multi-etablissements", text: "Un journal d'audit de toutes les modifications." },
    ],
  },
  {
    id: "dex",
    label: "Directeur d'exploitation",
    group: "Direction",
    headline: "Chaque site, de n'importe où.",
    shot: {
      src: "/site/haccp-d.webp",
      alt: "Tableau de bord HACCP du jour dans ALTAIR : ce qui est fait et ce qui reste à faire",
    },
    day: [
      { module: "haccp", text: "Vous consultez l'HACCP du jour de chaque établissement." },
      { module: "rh-planning", text: "Vous comparez le planning prévu et les heures pointées, site par site." },
      { module: "achats", text: "Vous suivez commandes, réceptions et inventaires de chaque cuisine." },
    ],
  },
  {
    id: "directeur",
    label: "Directeur de restaurant",
    group: "Direction",
    headline: "Votre semaine se prépare en quelques minutes.",
    shot: {
      src: "/site/planning-d.webp",
      alt: "Planning de la semaine dans ALTAIR : shifts par salarié, cuisine et salle",
    },
    day: [
      { module: "rh-planning", text: "Vous dupliquez la semaine type, ajustez et publiez." },
      { module: "rh-planning", text: "L'émargement vous montre les retards et les écarts." },
      { module: "marketing", text: "Vous programmez la publication de la semaine à partir d'une photo." },
    ],
  },
  {
    id: "rrh",
    label: "Responsable des ressources humaines",
    group: "Gestion",
    headline: "Les dossiers du personnel, enfin rangés.",
    shot: {
      src: "/site/equipe-d.webp",
      alt: "Équipe : collaborateurs, rôles, contrats et registre unique du personnel",
    },
    day: [
      { module: "rh-planning", text: "Fiche salarié, contrat, mutuelle, transport et documents au même endroit." },
      { module: "rh-planning", text: "Contrats signés en ligne et registre unique du personnel à jour." },
      { module: "rh-planning", text: "Congés, absences et acomptes suivis par compteur." },
    ],
  },
  {
    id: "manager",
    label: "Manager",
    group: "Salle et cuisine",
    headline: "Vous savez qui est là, et ce qui reste à faire.",
    shot: { src: "/site/pointeuse-d.webp", alt: "Pointeuse : heures prévues, pointées et écarts" },
    day: [
      { module: "rh-planning", text: "La pointeuse affiche les présents, les pauses et les retards." },
      { module: "haccp", text: "Vous suivez les listes de contrôle du service." },
      { module: "marketing", text: "Vous répondez aux avis de la semaine." },
    ],
  },
  {
    id: "serveur",
    label: "Serveur",
    group: "Salle et cuisine",
    headline: "Votre planning dans la poche.",
    shot: {
      src: "/site/mon_planning-m.webp",
      alt: "Mon planning sur le téléphone d'un salarié : ses shifts de la semaine, ses heures et ses congés",
    },
    day: [
      { module: "rh-planning", text: "L'application Mon planning montre vos shifts dès que la semaine est publiée." },
      { module: "rh-planning", text: "Vous signez votre planning depuis votre téléphone." },
      { module: "rh-planning", text: "Vous pointez sur la tablette : une signature suffit." },
    ],
  },
  {
    id: "chef",
    label: "Chef de cuisine",
    group: "Salle et cuisine",
    headline: "Votre cuisine tourne, vos chiffres aussi.",
    shot: {
      src: "/site/fiches_techniques-d.webp",
      alt: "Fiche technique : coût par portion, ingrédients et allergènes",
    },
    day: [
      { module: "achats", text: "Vous commandez depuis le catalogue de vos fournisseurs." },
      { module: "achats", text: "Vos fiches techniques donnent le coût de chaque portion." },
      { module: "haccp", text: "Les relevés et le nettoyage se suivent sur la tablette." },
    ],
  },
  {
    id: "second",
    label: "Second de cuisine",
    group: "Salle et cuisine",
    headline: "Les contrôles du jour, sans rien oublier.",
    shot: { src: "/site/haccp_releves-d.webp", alt: "Saisie des relevés de température par équipement" },
    day: [
      { module: "haccp", text: "Relevés de température et températures produit en quelques secondes." },
      { module: "achats", text: "Vous réceptionnez la livraison à partir de la commande." },
      { module: "achats", text: "Vous comptez l'inventaire par zone." },
    ],
  },
  {
    id: "cuisinier",
    label: "Cuisinier",
    group: "Salle et cuisine",
    headline: "La tablette vous dit quoi faire.",
    shot: {
      src: "/site/haccp_tracabilite-d.webp",
      alt: "Traçabilité : photo de l'étiquette, lot, date limite et allergènes",
    },
    day: [
      { module: "haccp", text: "Traçabilité : une photo de l'étiquette à l'ouverture d'un produit." },
      { module: "haccp", text: "Étiquettes de préparation avec la date limite." },
      { module: "rh-planning", text: "Votre planning sur votre téléphone." },
    ],
  },
  {
    id: "plongeur",
    label: "Plongeur",
    group: "Salle et cuisine",
    headline: "Simple, même sans avoir l'habitude.",
    shot: { src: "/site/haccp_nettoyage-d.webp", alt: "Plan de nettoyage du jour, poste par poste" },
    day: [
      { module: "haccp", text: "Le plan de nettoyage du jour : vous cochez ce qui est fait." },
      { module: "rh-planning", text: "Vous pointez sur la tablette, sans code à retenir." },
      { module: "rh-planning", text: "Votre planning sur votre téléphone." },
    ],
  },
  {
    id: "daf",
    label: "Responsable financier",
    group: "Gestion",
    headline: "Vos chiffres, rapprochés de Pennylane.",
    shot: {
      src: "/site/finance-d.webp",
      alt: "Mon argent dans ALTAIR : chiffre d'affaires, bénéfice avant et après impôt",
    },
    day: [
      { module: "finance", text: "Le bénéfice avant et après impôt, établissement par établissement." },
      { module: "finance", text: "Chaque facture rapprochée de sa commande, et les échéances à venir." },
      { module: "achats", text: "La valeur du stock à chaque inventaire." },
    ],
  },
  {
    id: "comptable",
    label: "Comptable",
    group: "Gestion",
    headline: "L'export du mois, sans ressaisie.",
    shot: {
      src: "/site/rh_fin_de_mois-d.webp",
      alt: "Fin de mois : ce qui reste à vérifier, puis les heures et les variables à transmettre pour la paie",
    },
    day: [
      { module: "rh-planning", text: "Un export mensuel des heures, absences et variables, prêt pour la paie." },
      { module: "finance", text: "Les factures fournisseurs déjà rapprochées des commandes." },
      { module: "multi-etablissements", text: "Un accès limité à ce qui vous concerne." },
    ],
  },
  {
    id: "groupe",
    label: "Responsable de groupe",
    group: "Groupe",
    headline: "Tous vos sites, dans un seul compte.",
    shot: {
      src: "/site/administration-d.webp",
      alt: "Mes restaurants dans ALTAIR : établissements, sociétés et participations",
    },
    day: [
      {
        module: "multi-etablissements",
        text: "Vous créez un établissement et invitez son équipe en quelques minutes.",
      },
      { module: "haccp", text: "Un même modèle de plan d'hygiène au départ, puis l'HACCP du jour site par site." },
      { module: "achats", text: "Une commande groupée pour plusieurs restaurants, avec un bon pour chacun." },
    ],
  },
  {
    id: "franchise",
    label: "Franchisé",
    group: "Groupe",
    headline: "Votre restaurant, vos données.",
    shot: {
      src: "/site/haccp_visite-d.webp",
      alt: "Visite blanche : ce qu'un inspecteur remarquerait, et où le corriger",
    },
    day: [
      {
        module: "multi-etablissements",
        text: "Vos données sont séparées de toutes les autres : aucun autre client ne les voit.",
      },
      { module: "haccp", text: "Un dossier d'hygiène toujours prêt pour un audit de l'enseigne." },
      { module: "rh-planning", text: "Planning et pointeuse pour votre équipe." },
    ],
  },
]);
