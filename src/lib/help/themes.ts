import { offerShown } from "@/lib/billing/switch";
import type { HelpGuide } from "./types";

type Area = HelpGuide["area"];

/**
 * Tour 94 : les guides rangés par thème. Soixante-neuf titres à la suite pour RH, trente-six pour un salarié, sans un
 * seul titre de section : avec un lecteur d'écran il fallait les parcourir un par un, et à l'œil tout se ressemblait.
 * Le thème vient de la page du geste. Celui qui n'a pas de page reçoit tout le reste : aucun guide ne disparaît.
 */
const THEMES: Partial<Record<Area, readonly { title: string; pages?: RegExp }[]>> = {
  salarie: [
    { title: "Mes horaires et mon travail", pages: /^\/mon-planning($|\/(heures|pointer|signer|equipe|agenda|qcm)\b)/ },
    { title: "Mes congés et mes disponibilités", pages: /^\/mon-planning\/(absences|disponibilites)\b/ },
    { title: "Ma paie et mes papiers", pages: /^\/mon-planning\/(documents|signature|acompte|transport)\b/ },
    { title: "Mon compte et mon téléphone" },
  ],
  haccp: [
    {
      title: "Les températures",
      pages: /^\/haccp\/(releves|temperatures|sondes|thermometres|equipements|refroidissement|decongelation|huiles)\b/,
    },
    { title: "Les produits", pages: /^\/haccp\/(receptions|etiquettes|tracabilite|allergenes|rappels|qualite)\b/ },
    { title: "Le nettoyage et l'équipe", pages: /^\/haccp\/(nettoyage|nuisibles|personnel|checklists|heures)\b/ },
    { title: "Les contrôles et les preuves" },
  ],
  rh: [
    { title: "Le planning", pages: /^\/planning\b/ },
    { title: "Les congés et les absences", pages: /^\/(equipe\/(conges|demandes)|rh\/conges)\b/ },
    {
      title: "La paie",
      pages: /^\/(pointeuse\/paie|rh\/(acomptes|bulletins|fin-de-mois|masse-salariale|transports))\b/,
    },
    { title: "Les pointages et les heures", pages: /^\/(pointeuse|rh\/(presence|bande-heures))\b/ },
    { title: "Les obligations de l'employeur", pages: /^\/(equipe\/employeur|rh\/(controle|duerp|trames))\b/ },
    { title: "Embaucher et ajouter une personne", pages: /^\/equipe\/(nouveau|importer)\b/ },
    { title: "Les salariés et leurs documents" },
  ],
  achats: [
    { title: "Commander et recevoir" },
    {
      title: "Les prix et les fournisseurs",
      pages: /^\/(fournisseurs|achats\/(mercuriales|prix|comparatif|demandes-de-prix))\b/,
    },
    { title: "Les factures et les avoirs", pages: /^\/achats\/(factures|avoirs|controle)\b/ },
    { title: "Le stock", pages: /^\/stocks\b/ },
    { title: "Les recettes et la carte", pages: /^\/menus\b/ },
  ],
  finance: [
    { title: "Le résultat et les prévisions" },
    { title: "Les factures et les charges", pages: /^\/finance\/(a-payer|factures|charges|commissions|categories)/ },
    { title: "La banque", pages: /^\/banque\b/ },
    { title: "Les ventes et la caisse", pages: /^\/ventes\b/ },
    { title: "Le comptable et la fin de mois", pages: /^\/finance\/(comptable|clotures|pre-bilan)\b/ },
  ],
  marketing: [
    { title: "Les avis et la fiche Google", pages: /^\/(reputation|referencement)\b/ },
    { title: "Les réseaux sociaux", pages: /^\/(instagram|facebook|xiaohongshu|whatsapp|reseaux-sociaux)\b/ },
    { title: "Les réservations et les clients", pages: /^\/(reservations-google|groupes|clients|marketing)(\/|$|\?)/ },
    { title: "Les fichiers PDF", pages: /^\/(altair-pdf|mes-fichiers)\b/ },
    { title: "Les campagnes et les rapports" },
  ],
  administratif: [
    { title: "Les pannes et l'entretien", pages: /^\/(administratif\/pannes|maintenance)\b/ },
    { title: "Le registre de sécurité", pages: /^\/administratif\/securite\b/ },
    { title: "Les documents et les contrôles" },
  ],
  reglages: [
    { title: offerShown() ? "Mes restaurants et l'abonnement" : "Mes restaurants", pages: /^\/administration\b/ },
    { title: "Les alertes et les e-mails", pages: /^\/(notifications|equipe\/emails)\b/ },
    { title: "Mon compte", pages: /^\/profil\b/ },
    { title: "Les appareils et les applications" },
  ],
};

/** Un geste sans retour ne vient jamais en tête de son thème. */
const SANS_RETOUR = /^(supprimer-mon-compte|fermer-son-compte)$/;
const alaFin = (g: HelpGuide) => Number(SANS_RETOUR.test(g.slug));

/** Une courte liste se lit d'un coup d'œil : elle reste sans titres. */
const COURTE = 8;

export type HelpTheme = { title: string | null; guides: HelpGuide[] };

export function themesOf(area: Area, guides: readonly HelpGuide[]): HelpTheme[] {
  const defs = THEMES[area];
  if (!defs || guides.length <= COURTE) return guides.length ? [{ title: null, guides: [...guides] }] : [];
  const rest = defs.findIndex((t) => !t.pages);
  const themeOf = (g: HelpGuide) => {
    const i = defs.findIndex((t) => t.pages?.test(g.href));
    return i < 0 ? rest : i;
  };
  return defs
    .map((t, i) => ({
      title: t.title,
      guides: guides.filter((g) => themeOf(g) === i).sort((a, b) => alaFin(a) - alaFin(b)),
    }))
    .filter((t) => t.guides.length > 0);
}
