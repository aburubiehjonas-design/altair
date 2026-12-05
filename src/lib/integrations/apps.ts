/**
 * Page « Intégrations » (cahier des charges V2 §3) : une carte par application, rangée dans 8 rubriques.
 * Module pur (sans base) : décrit QUELLE application est montrée, avec quel connecteur du registre et quels liens.
 * L'état réel (connecté, erreur, compte, dernière synchronisation) est calculé par services/integrations-hub.ts,
 * jamais déclaré ici. Les informations techniques restent dans le registre (paramètres avancés : /connect/[provider]).
 */
import { CONNECTORS, connectorAvailability, type Availability } from "./registry";

export const APP_SECTIONS = [
  { code: "comptabilite", label: "Comptabilité" },
  { code: "caisse", label: "Logiciels de caisse" },
  { code: "communication", label: "Communication" },
  { code: "marketing", label: "Marketing" },
  { code: "reservations", label: "Réservations" },
  { code: "rh", label: "Ressources humaines" },
  { code: "achats", label: "Achats" },
  { code: "autres", label: "Autres services" },
] as const;
export type AppSection = (typeof APP_SECTIONS)[number]["code"];
export const isAppSection = (v: string | null | undefined): v is AppSection => APP_SECTIONS.some((s) => s.code === v);

/**
 * Comment l'application se connecte :
 * - token : clé ou jeton collé une fois (chiffré côté serveur) ;
 * - oauth : bouton « Se connecter avec … » chez l'éditeur ;
 * - public : données publiques lues par le serveur, rien à connecter ;
 * - partner : l'éditeur doit d'abord ouvrir un accès (pas de bouton Connecter) ;
 * - choose : prestataire pas encore choisi.
 */
export type ConnectMode = "token" | "oauth" | "public" | "partner" | "choose";

export interface AppDef {
  key: string;
  name: string;
  section: AppSection;
  /** Connecteur du registre (fiche technique, connexions enregistrées). */
  provider: string;
  /** Logo libre (logos.ts) ; sinon initiales. */
  logo: string | null;
  mode: ConnectMode;
  /** En une phrase, ce que l'application apporte à ALTAIR. */
  purpose: string;
  /** Page où l'on se connecte (bouton Connecter). */
  connectHref: string | null;
  /** Page de réglage fonctionnel (bouton Configurer). */
  configureHref: string | null;
  /** La connexion est propre à chaque établissement (un jeton par restaurant). */
  perEstablishment?: true;
}

export const APPS: readonly AppDef[] = [
  // Comptabilité
  { key: "pennylane", name: "Pennylane", section: "comptabilite", provider: "pennylane", logo: null, mode: "token", perEstablishment: true,
    purpose: "Factures fournisseurs et clients, règlements et trésorerie.", connectHref: "/banque/pennylane", configureHref: "/banque/pennylane" },
  { key: "banques", name: "Banques (par Pennylane)", section: "comptabilite", provider: "pennylane", logo: null, mode: "token", perEstablishment: true,
    purpose: "Soldes et opérations de vos comptes, lus dans Pennylane (aucune connexion bancaire directe).", connectHref: "/banque/pennylane", configureHref: "/banque/tresorerie" },
  { key: "stripe", name: "Paiement en ligne", section: "comptabilite", provider: "stripe", logo: "stripe", mode: "choose",
    purpose: "Acomptes et liens de paiement des devis. Prestataire à choisir (frais à valider).", connectHref: null, configureHref: null },
  { key: "einvoicing", name: "Facturation électronique", section: "comptabilite", provider: "einvoicing", logo: null, mode: "choose",
    purpose: "Réception et émission des factures électroniques obligatoires.", connectHref: null, configureHref: null },
  // Caisse
  { key: "cashpad", name: "Cashpad", section: "caisse", provider: "cashpad", logo: null, mode: "partner",
    purpose: "Ventes, tickets, couverts et clôtures de caisse.", connectHref: null, configureHref: "/ventes" },
  { key: "lightspeed", name: "Lightspeed", section: "caisse", provider: "lightspeed", logo: null, mode: "partner",
    purpose: "Ventes, tickets et clôtures (Lightspeed Restaurant).", connectHref: null, configureHref: "/ventes" },
  { key: "zelty", name: "Zelty", section: "caisse", provider: "zelty", logo: null, mode: "partner",
    purpose: "Ventes, tickets et clôtures.", connectHref: null, configureHref: "/ventes" },
  { key: "laddition", name: "L'Addition", section: "caisse", provider: "laddition", logo: null, mode: "partner",
    purpose: "Ventes, tickets et clôtures.", connectHref: null, configureHref: "/ventes" },
  { key: "autres_caisses", name: "Autres caisses", section: "caisse", provider: "tiller", logo: null, mode: "partner",
    purpose: "Tiller, SumUp, Square, Innovorder… : export de caisse importé tel quel.", connectHref: null, configureHref: "/ventes" },
  // Communication
  { key: "gmail", name: "Gmail (envoi)", section: "communication", provider: "gmail", logo: "gmail", mode: "token",
    purpose: "Invitations, plannings, rapports et devis envoyés depuis votre adresse.", connectHref: "/equipe/emails", configureHref: "/equipe/emails" },
  { key: "gmail_inbox", name: "Gmail (boîte de réception)", section: "communication", provider: "gmail_inbox", logo: "gmail", mode: "oauth",
    purpose: "Factures, devis et attestations reçus par e-mail, repérés tout seuls.", connectHref: "/boite-mail/boites", configureHref: "/boite-mail/boites" },
  { key: "whatsapp", name: "WhatsApp Business", section: "communication", provider: "whatsapp", logo: "whatsapp", mode: "partner",
    purpose: "Partage du Flash et messages aux clients.", connectHref: null, configureHref: null },
  { key: "google_calendar", name: "Google Calendar", section: "communication", provider: "google_calendar", logo: "google_calendar", mode: "partner",
    purpose: "Groupes, livraisons et rendez-vous dans l'agenda de l'équipe.", connectHref: null, configureHref: null },
  // Marketing
  { key: "instagram", name: "Instagram", section: "marketing", provider: "meta", logo: "instagram", mode: "token", perEstablishment: true,
    purpose: "Publications planifiées et statistiques.", connectHref: "/reseaux-sociaux/reglages", configureHref: "/reseaux-sociaux/reglages" },
  { key: "facebook", name: "Facebook", section: "marketing", provider: "meta", logo: "facebook", mode: "token", perEstablishment: true,
    purpose: "Publications de la page et statistiques.", connectHref: "/reseaux-sociaux/reglages", configureHref: "/reseaux-sociaux/reglages" },
  { key: "meta_business", name: "Meta Business", section: "marketing", provider: "meta", logo: "meta", mode: "token", perEstablishment: true,
    purpose: "Jeton de page qui relie Instagram et Facebook à ALTAIR.", connectHref: "/reseaux-sociaux/reglages", configureHref: "/reseaux-sociaux/reglages" },
  { key: "google_business", name: "Google Business Profile", section: "marketing", provider: "google_account", logo: "google", mode: "oauth",
    purpose: "Avis Google, réponses et actualités de la fiche.", connectHref: "/connect/oauth/google", configureHref: "/reputation/google" },
  // Réservations
  { key: "thefork", name: "TheFork", section: "reservations", provider: "thefork", logo: null, mode: "partner",
    purpose: "Réservations TheFork dans l'agenda d'ALTAIR.", connectHref: null, configureHref: "/reservations/plateformes" },
  { key: "opentable", name: "OpenTable", section: "reservations", provider: "opentable", logo: null, mode: "partner",
    purpose: "Réservations OpenTable dans l'agenda d'ALTAIR.", connectHref: null, configureHref: "/reservations/plateformes" },
  { key: "zenchef", name: "Zenchef", section: "reservations", provider: "zenchef", logo: null, mode: "partner",
    purpose: "Réservations, clients et avis Zenchef.", connectHref: null, configureHref: "/reservations/horaires" },
  { key: "google_reserve", name: "Réserver avec Google", section: "reservations", provider: "google_reserve", logo: "google", mode: "partner",
    purpose: "Réservations prises dans Google Maps.", connectHref: null, configureHref: "/reservations/horaires" },
  // Ressources humaines
  { key: "net_entreprises", name: "Net-entreprises", section: "rh", provider: "net_entreprises", logo: null, mode: "partner",
    purpose: "Dépôt des déclarations sociales.", connectHref: null, configureHref: "/equipe" },
  { key: "urssaf_dpae", name: "URSSAF (DPAE)", section: "rh", provider: "urssaf_dpae", logo: null, mode: "partner",
    purpose: "Déclaration préalable à l'embauche et accusé de réception.", connectHref: null, configureHref: "/equipe" },
  { key: "payroll", name: "Logiciel de paie", section: "rh", provider: "payroll_software", logo: null, mode: "choose",
    purpose: "Éléments de paie transmis au gestionnaire de paie.", connectHref: null, configureHref: "/pointeuse/paie" },
  // Achats
  { key: "metro", name: "METRO", section: "achats", provider: "metro", logo: null, mode: "partner",
    purpose: "Catalogue, commandes et factures.", connectHref: null, configureHref: "/achats" },
  { key: "transgourmet", name: "Transgourmet", section: "achats", provider: "transgourmet", logo: null, mode: "partner",
    purpose: "Catalogue, commandes et avoirs.", connectHref: null, configureHref: "/achats" },
  { key: "sysco", name: "Sysco", section: "achats", provider: "sysco", logo: null, mode: "partner",
    purpose: "Commandes et factures.", connectHref: null, configureHref: "/achats" },
  { key: "pomona", name: "Pomona", section: "achats", provider: "pomona", logo: null, mode: "partner",
    purpose: "Catalogue, commandes et factures.", connectHref: null, configureHref: "/achats" },
  // Autres
  { key: "meteo", name: "Météo-France", section: "autres", provider: "meteo_france_public", logo: null, mode: "public",
    purpose: "Pluie et températures, pour expliquer et prévoir l'activité.", connectHref: null, configureHref: "/finance/previsions" },
  { key: "tourisme", name: "Données touristiques", section: "autres", provider: "datatourisme", logo: null, mode: "public",
    purpose: "Événements autour du restaurant (DATAtourisme).", connectHref: null, configureHref: "/finance/previsions" },
  { key: "sondes", name: "Thermomètres connectés", section: "autres", provider: "haccp_sensors", logo: null, mode: "token",
    purpose: "Températures des frigos relevées toutes seules (HACCP).", connectHref: "/haccp/sondes", configureHref: "/haccp/sondes" },
  { key: "ia", name: "Intelligence artificielle", section: "autres", provider: "anthropic", logo: "claude", mode: "token",
    purpose: "Facultatif : ALTAIR fonctionne sans clé payante.", connectHref: "/intelligence/reglages", configureHref: "/intelligence/reglages" },
  { key: "signature", name: "Signature électronique", section: "autres", provider: "esignature", logo: null, mode: "choose",
    purpose: "Signature intégrée à ALTAIR ; prestataire qualifié à choisir si besoin.", connectHref: null, configureHref: null },
  { key: "stockage", name: "Google Drive", section: "autres", provider: "google_drive", logo: "google_drive", mode: "partner",
    purpose: "Copie des documents dans votre espace de stockage.", connectHref: null, configureHref: null },
];

export const appByKey = (key: string) => APPS.find((a) => a.key === key) ?? null;
export const appAvailability = (a: AppDef): Availability => {
  const def = CONNECTORS.find((c) => c.provider === a.provider);
  return def ? connectorAvailability(def) : "unavailable";
};

/** Initiales d'une application sans logo libre (« L'Addition » → « LA », « Net-entreprises » → « NE »). */
export function initials(name: string): string {
  const words = name.replace(/\(.*?\)/g, "").split(/[\s'’-]+/).filter((w) => /[A-Za-zÀ-ÿ0-9]/.test(w));
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/**
 * État affiché sur une carte, du plus simple au plus technique :
 * - connected : un appel réel a réussi et aucune erreur depuis ;
 * - error : un accès est enregistré mais le dernier appel a échoué (à reconnecter) ;
 * - checking : accès enregistré, en attente du premier test réel (jamais « connecté » avant) ;
 * - active : données publiques lues avec succès par le serveur ;
 * - pending : données publiques pas encore lues (aucune lecture réussie ni en erreur) ;
 * - available : connexion possible tout de suite ;
 * - waiting : l'éditeur doit d'abord ouvrir l'accès, ou le prestataire n'est pas choisi.
 */
export type AppState = "connected" | "error" | "checking" | "active" | "pending" | "available" | "waiting";
export const APP_STATE_LABEL: Record<AppState, string> = {
  connected: "Connecté", error: "À reconnecter", checking: "Test en attente", active: "Actif", pending: "Pas encore lu", available: "Non connecté", waiting: "Accès à obtenir",
};
export const APP_STATE_TONE: Record<AppState, "success" | "danger" | "warning" | "neutral"> = {
  connected: "success", error: "danger", checking: "warning", active: "success", pending: "neutral", available: "neutral", waiting: "neutral",
};

/** Une ligne de connexion telle que le service la résume (aucun secret). */
export interface ConnLite { status: string; hasSecret: boolean; lastError: string | null }

/** État d'une carte à partir de ses connexions enregistrées. Une erreur l'emporte toujours sur un succès ailleurs. */
export function appState(mode: ConnectMode, conns: readonly ConnLite[], opts: { connectable: boolean; publicOk?: boolean | null } = { connectable: false }): AppState {
  const live = conns.filter((c) => c.hasSecret && c.status !== "disabled");
  if (live.some((c) => c.status === "error" || !!c.lastError)) return "error";
  if (live.some((c) => c.status === "connected")) return "connected";
  if (live.length) return "checking";
  if (mode === "public") return opts.publicOk === true ? "active" : opts.publicOk === false ? "error" : "pending";
  return opts.connectable ? "available" : "waiting";
}
