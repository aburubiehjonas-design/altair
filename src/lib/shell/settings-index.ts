/**
 * Index des réglages (audit 360° C07-001, 23/12/2026) : chaque réglage courant avec les mots que l'on tape pour le trouver
 * (« SIRET », « tampon », « rôle », « mot de passe »). Utilisé par la recherche (/recherche et Ctrl K). Règle pure : on ne
 * propose que les réglages permis au compte, avec le même droit que la garde de la page ; les pages d'un module fermé sont
 * retirées ensuite par `openSearchGroups`, comme tous les résultats.
 */
import type { Permission } from "@/lib/auth/permissions";
import { bestMatches, matchRank, searchKey } from "@/lib/search/pages";
import type { SearchGroup } from "@/lib/services/core/search";
import { moduleSettingsFor } from "./module-settings";

/** Fiche du restaurant en cours : l'adresse choisit le restaurant retenu (voir la page de la fiche). */
export const CURRENT_ESTABLISHMENT = "courant";
const FICHE = `/administration/etablissements/${CURRENT_ESTABLISHMENT}`;

export type SettingEntry = {
  href: string;
  label: string;
  /** Où il se trouve, montré sous son nom. */
  where: string;
  words: readonly string[];
  /** Tous ces droits sont demandés (vide : tout le monde). */
  permissions: readonly Permission[];
  /** Réservé au propriétaire avec accès à tous les restaurants. */
  owner?: boolean;
  /** Concerne un restaurant : rien à montrer dans la console d'ALTAIR. */
  restaurant?: boolean;
  /** Module qui a déjà ce réglage chez lui : rien à montrer deux fois quand il est ouvert. */
  sans?: string;
};

/** Page qui rassemble les réglages de chaque module. */
const ALL_SETTINGS = "Réglages des modules";

export const SETTINGS: readonly SettingEntry[] = [
  {
    href: "/profil",
    label: "Mon compte",
    where: "Réglages",
    words: [
      "mot de passe",
      "mdp",
      "prenom",
      "photo de profil",
      "mon nom",
      "mon e-mail",
      "changer d'e-mail",
      "mon adresse mail",
      "modifier mon e-mail",
      "mon mail",
      "modifier mon mail",
      "changer de mail",
      "ma photo",
      "mon numero",
      "mon telephone",
      "nouveau numero de telephone",
      "changer mon numero",
      "profil",
      "deconnexion",
      "mes acces",
      "application",
    ],
    permissions: [],
  },
  {
    href: "/?affichage=1#affichage",
    label: "Personnaliser l'accueil",
    where: "Accueil",
    words: ["mon accueil", "masquer un chiffre", "choisir mes chiffres", "affichage de l'accueil"],
    permissions: ["dashboard.view"],
  },
  {
    href: "/profil/appareils",
    label: "Appareils connectés",
    where: "Mon compte",
    words: [
      "session",
      "telephone perdu",
      "quelqu'un utilise mon compte",
      "compte pirate",
      "deconnecter partout",
      "deconnecter un appareil",
      "telephone vole",
      "appareil vole",
      "securite",
    ],
    permissions: [],
  },
  {
    href: "/notifications/preferences",
    label: "Mes notifications",
    where: "Mon compte",
    words: [
      "alerte",
      "rappel",
      "push",
      "couper les notifications",
      "ne plus recevoir d'e-mails",
      "e-mail recu",
      "ne plus recevoir de mails",
      "notifications sur mon telephone",
      "trop de notifications",
      "silence",
      "trop de mails",
      "trop d'e-mails",
      "recois trop de mails",
      "arreter les mails",
      "arreter les e-mails",
      "notifications le soir",
      "notifications la nuit",
      "notifications",
      "deranger",
      "etre derange la nuit",
    ],
    permissions: [],
  },
  {
    href: FICHE,
    label: "Fiche du restaurant",
    where: "Mes restaurants › Identité",
    words: [
      "siret",
      "adresse",
      "code postal",
      "ville",
      "code ape",
      "naf",
      "convention collective",
      "idcc",
      "telephone du restaurant",
      "telephone restaurant",
      "nom du restaurant",
      "nom de mon restaurant",
      "changer de societe",
      "passer dans une autre societe",
      "e-mail du restaurant",
      "supprimer un restaurant",
      "etablissement",
      "reprendre les reglages",
      "copier les reglages",
      "copier un restaurant",
      "dupliquer un restaurant",
    ],
    permissions: ["structure.manage"],
    restaurant: true,
  },
  {
    href: `${FICHE}?onglet=employeur`,
    label: "Mentions employeur",
    where: "Mes restaurants › Employeur",
    words: [
      "urssaf",
      "dpae",
      "identifiants dpae",
      "representant legal",
      "gerant",
      "president",
      "mutuelle",
      "retraite",
      "prevoyance",
      "medecine du travail",
      "sante au travail",
      "videosurveillance",
      "camera",
      "siege social",
      "mentions legales",
      "rcs",
      "ville du rcs",
    ],
    permissions: ["structure.manage", "team.manage"],
    restaurant: true,
  },
  {
    href: `${FICHE}?onglet=signature`,
    label: "Signature et tampon",
    where: "Mes restaurants › Signature",
    words: [
      "paraphe",
      "signature du gerant",
      "cachet",
      "signataire",
      "signer les contrats",
      "signature sur les contrats",
      "signature des contrats",
    ],
    permissions: ["structure.manage", "team.manage"],
    restaurant: true,
  },
  {
    href: "/administration",
    label: "Mes restaurants et sociétés",
    where: "Réglages",
    words: [
      "societe",
      "holding",
      "participation",
      "associe",
      "actionnaire",
      "siren",
      "tva intracommunautaire",
      "numero de tva",
      "nouvel etablissement",
      "creer un etablissement",
      "nouveau restaurant",
      "creer un restaurant",
      "creer une societe",
      "ajouter un restaurant",
      "deuxieme restaurant",
      "supprimer une societe",
      "exercice comptable",
      "mois de cloture",
      "impot sur les societes",
      "dsn",
      "raison sociale",
      "changer la raison sociale",
      "forme juridique",
      "statut juridique",
      "configuration",
    ],
    permissions: ["structure.view"],
    restaurant: true,
  },
  {
    href: "/administration/jours",
    label: "Jours de fermeture",
    where: "Mes restaurants",
    words: [
      "jours d'ouverture",
      "horaires d'ouverture",
      "fermer le restaurant",
      "fermer un jour",
      "fermer pour travaux",
      "vacances du restaurant",
      "conges du restaurant",
      "fermeture annuelle",
      "jour de repos",
    ],
    permissions: ["haccp.manage"],
    restaurant: true,
    sans: "haccp",
  },
  {
    href: "/administration/comparer",
    label: "Comparer deux restaurants",
    where: "Mes restaurants",
    words: [
      "comparer les reglages",
      "comparer mes restaurants",
      "difference entre deux restaurants",
      "reglages differents",
      "memes reglages",
    ],
    permissions: ["structure.view"],
    restaurant: true,
  },
  {
    href: "/administration/membres",
    label: "Équipe et accès",
    where: "Réglages",
    words: [
      "inviter",
      "associe",
      "collegue",
      "role",
      "permission",
      "droit",
      "acces",
      "utilisateur",
      "membre",
      "administrateur",
      "manager",
      "responsable",
      "comptable",
      "lecture seule",
      "transferer la direction",
      "changer de proprietaire",
      "renvoyer une invitation",
      "retirer un acces",
      "enlever quelqu'un",
      "bloquer quelqu'un",
      "bloquer un salarie",
      "supprimer un utilisateur",
      "profil metier",
      "qui voit les salaires",
      "qui peut voir",
      "cacher les salaires",
    ],
    permissions: ["members.manage"],
  },
  {
    href: "/administration/membres/alertes",
    label: "Qui est prévenu",
    where: "Équipe et accès",
    words: [
      "qui recoit les alertes",
      "qui recoit les notifications",
      "destinataires des alertes",
      "alertes de l'equipe",
      "personne ne recoit",
    ],
    permissions: ["members.manage"],
    restaurant: true,
  },
  {
    href: "/administration/connexions",
    label: "Connexions",
    where: "Réglages",
    words: [
      "google",
      "facebook",
      "instagram",
      "xiaohongshu",
      "club des groupes",
      "relier un compte",
      "connecter google",
      "relier google",
      "debrancher google",
      "connecter facebook",
      "relier facebook",
      "connecter instagram",
      "relier instagram",
      "connecter pennylane",
      "relier pennylane",
      "connecter la caisse",
      "brancher la caisse",
      "relier la caisse",
      "connecter gmail",
      "logiciel",
      "integration",
      "api",
      "cle api",
    ],
    permissions: [],
    restaurant: true,
  },
  {
    href: "/equipe/emails",
    label: "Boîte Gmail d'envoi",
    where: "Connexions",
    words: [
      "gmail",
      "smtp",
      "adresse d'envoi",
      "envoi des e-mails",
      "expediteur",
      "adresse mail d'envoi",
      "adresse e-mail d'envoi",
      "mails envoyes avec mon adresse",
      "envoyer avec mon adresse",
    ],
    permissions: ["team.view", "connect.manage"],
    restaurant: true,
  },
  {
    href: "/ventes/caisse",
    label: "Caisse Cashpad",
    where: "Connexions",
    words: ["cashpad", "caisse", "logiciel de caisse"],
    permissions: ["sales.view"],
    restaurant: true,
  },
  {
    href: "/banque/pennylane",
    label: "Pennylane",
    where: "Connexions",
    words: ["pennylane", "comptabilite", "expert comptable", "banque"],
    permissions: ["bank.view"],
    restaurant: true,
  },
  {
    href: "/haccp/etiquettes",
    label: "Imprimante d'étiquettes",
    where: "HACCP › Étiquettes",
    words: ["imprimante", "imprimer une etiquette", "bluetooth"],
    permissions: ["haccp.view"],
    restaurant: true,
  },
  {
    href: "/reputation/lien",
    label: "Logo de la carte d'avis",
    where: "Marketing › Lien et QR code d'avis",
    words: ["logo", "carte d'avis"],
    permissions: ["reviews.view"],
    restaurant: true,
  },
  {
    href: "/?modules=1#gerer-modules",
    label: "Gérer mes modules",
    where: "Accueil",
    words: [
      "activer un module",
      "desactiver un module",
      "afficher un module",
      "masquer un module",
      "cacher un module",
      "enlever un module",
      "ajouter un module",
      "desactiver le marketing",
      "desactiver le haccp",
      "je n'utilise pas le haccp",
      "je n'utilise pas le marketing",
    ],
    permissions: ["dashboard.view", "structure.manage"],
    restaurant: true,
  },
  {
    href: "/administration/modules",
    label: ALL_SETTINGS,
    where: "Réglages",
    words: ["parametre", "module", "option", "reglage", "personnaliser", "configuration", "configurer"],
    permissions: ["structure.view"],
    restaurant: true,
  },
  {
    href: "/administration/journal",
    label: "Journal et données",
    where: "Réglages",
    words: [
      "journal",
      "historique des actions",
      "qui a fait quoi",
      "qui a modifie",
      "qui a supprime",
      "historique des modifications",
      "exporter mes donnees",
      "exporter",
      "archive",
      "sauvegarde",
      "telecharger",
      "qui a change",
      "qui a change ce reglage",
      "revenir en arriere",
      "remettre l'ancien reglage",
      "annuler un reglage",
      "ancienne valeur",
    ],
    permissions: ["audit.view"],
  },
  {
    href: "/administration/donnees/conservation",
    label: "Durées de conservation",
    where: "Journal et données",
    words: ["rgpd", "conservation", "donnees personnelles", "effacement", "cnil"],
    permissions: ["privacy.view"],
    restaurant: true,
  },
  {
    href: "/administration/fermer",
    label: "Fermer le compte",
    where: "Journal et données",
    // Jamais « fermer » seul : « fermer pour travaux » proposait d'abord de fermer le compte (C08-273).
    words: [
      "resilier",
      "resilier mon abonnement",
      "supprimer mon compte",
      "quitter altair",
      "cloturer mon compte",
      "arreter altair",
    ],
    permissions: [],
    owner: true,
    restaurant: true,
  },
];

/** Mots en plus pour les réglages d'un module (leur nom et leur description servent déjà). */
const MODULE_WORDS: Record<string, readonly string[]> = {
  "/haccp/heures": [
    "fermer pour travaux",
    "fermer une semaine",
    "fermer le dimanche",
    "ferme pour conges",
    "plats temoins",
    "heures releves",
    "horaires d'ouverture",
    "jours de fermeture",
    "fermer le restaurant",
    "fermer un jour",
    "rappel",
    "vacances du restaurant",
    "conges du restaurant",
    "fermeture annuelle",
    "heure des releves",
    "changer l'heure des releves",
    "rappel temperature",
  ],
  "/haccp/equipements": ["frigo", "congelateur", "chambre froide", "temperature"],
  "/achats/reglages": ["seuil", "hausse de prix", "tolerance", "alerte prix", "alerte de prix"],
  "/pointeuse/reglages": [
    "photo pointage",
    "borne",
    "qr code",
    "badgeuse",
    "photo a la pointeuse",
    "photo de la pointeuse",
  ],
  "/planning/modeles": ["shift", "horaires types", "horaires predefinis", "horaires habituels", "favori"],
  "/reputation/reponses": ["reponses avis", "avis google", "reponse automatique", "mots interdits"],
  "/reputation/actualites/reglages": ["actualites google", "publication automatique"],
  "/rh/trames": ["contrat", "modele de contrat", "cdi", "cdd", "extra"],
  "/ventes/reglages": ["famille", "service", "midi", "soir"],
};
const DEVICE_WORDS = ["tablette", "telephone", "appareil", "qr code", "ipad"];

/** Réglages ouverts à ce compte : ceux d'ALTAIR, puis ceux de chaque module. */
export function settingsFor(
  visible: (slug: string) => boolean,
  can: (p: Permission) => boolean,
  opts: { console?: boolean; owner?: boolean } = {},
): SettingEntry[] {
  const general = SETTINGS.filter(
    (e) =>
      e.permissions.every(can) &&
      (!e.owner || opts.owner === true) &&
      !(opts.console && e.restaurant === true) &&
      !(e.sans && visible(e.sans)),
  );
  if (opts.console) return general;
  const modules = moduleSettingsFor(visible, can).flatMap((c) =>
    c.links.map((l) => ({
      href: l.href,
      label: l.href.endsWith("/appareils") ? `${l.label} ${c.label}` : l.label,
      where: `Modules › ${c.label}`,
      words: [l.hint, ...(l.href.endsWith("/appareils") ? DEVICE_WORDS : (MODULE_WORDS[l.href] ?? []))],
      permissions: [l.permission],
    })),
  );
  return [...general, ...modules];
}

/** Réglages qui correspondent à la recherche, les plus proches d'abord (mêmes règles que les pages). */
export function searchSettings(entries: readonly SettingEntry[], rawQuery: string, limit = 6): SearchGroup | null {
  const q = searchKey(rawQuery);
  if (q.length < 2) return null;
  const found = entries.flatMap((e) => {
    // « Ma photo », « mon téléphone » : un réglage de la personne, avant les pages qui n'ont que « photo » (C08-276).
    // « Réglages », « paramètres » tout court : la page qui les rassemble, avant « Réglages » des Achats (C07-285).
    const mine =
      /^(?:(?:mon|ma|mes) .*|reglage|parametre|configuration)$/.test(q) && e.words.some((w) => searchKey(w) === q);
    const rank = mine ? -1 : matchRank(e.label, e.words, q, rawQuery);
    return rank === null
      ? []
      : [{ item: { id: `reglage:${e.href}`, title: e.label, detail: e.where, href: e.href }, rank }];
  });
  // « Configurer la caisse » : le réglage nommé suffit, sans la page qui les rassemble devant lui (C07-291).
  const gathers = (f: (typeof found)[number]) => f.item.title === ALL_SETTINGS && !/module/.test(q);
  const named = found.filter((f) => !gathers(f));
  const kept = found.filter((f) => !gathers(f) || f.rank < 3 || !named.some((n) => n.rank < 4));
  return kept.length ? { key: "reglages", label: "Réglages", ...bestMatches(kept, limit) } : null;
}

/**
 * Une fiche (salarié, produit, fournisseur…) répond mieux que cette page : son nom contient un mot qui commence par la
 * recherche alors que la page lui ressemble seulement, ou le mot entier alors que la page ne le contient pas.
 */
const recordFirst = (g: SearchGroup, found: readonly SearchGroup[], rawQuery: string) => {
  const q = searchKey(rawQuery);
  if (q.length < 2 || !(g.weak || g.loose)) return false;
  const word = g.weak ? ` ${q}` : ` ${q} `;
  return found.some((f) => f.items.some((i) => ` ${searchKey(i.title)} `.includes(word)));
};

/**
 * Réglages juste après les pages du menu ; une page déjà proposée comme réglage n'est pas répétée. Si l'un des deux n'a
 * qu'une ressemblance et l'autre un vrai résultat, la ressemblance disparaît (« acompte » proposait « Mon compte »).
 * Une simple ressemblance passe après les fiches qui portent vraiment le mot tapé : « camille » ouvrait « Familles et services ».
 * Un réglage dont le titre est tapé en entier passe devant : « Mon compte » ouvrait d'abord « Compteurs de congés payés ».
 */
export function withSettings(
  pages: SearchGroup | null,
  settings: SearchGroup | null,
  found: readonly SearchGroup[],
  rawQuery = "",
): SearchGroup[] {
  const sure = [pages, settings].some((g) => g && !g.weak);
  const [p, s] = [pages, settings].map((g) => (g && sure && g.weak ? null : g));
  if (!s || !p) {
    const only = p ?? s;
    if (only && recordFirst(only, found, rawQuery)) return [...found, only];
  }
  if (!s) return p ? [p, ...found] : [...found];
  // Page du menu tapée par son titre exact (« Mes restaurants ») : elle reste devant, et n'est pas répétée comme réglage.
  const keep = p?.exact && !s.exact ? p.items[0]!.href : null;
  const settingItems = s.items.filter((i) => i.href !== keep);
  const shown = new Set(settingItems.map((i) => i.href));
  const left = p?.items.filter((i) => !shown.has(i.href)) ?? [];
  const others = p && left.length ? [{ ...p, items: left }] : [];
  const rest = settingItems.length ? [{ ...s, items: settingItems }] : [];
  if (p && recordFirst(p, found, rawQuery) && recordFirst(s, found, rawQuery)) return [...found, ...others, ...rest];
  // Toute la phrase tapée est dans un réglage, un seul de ses mots dans les pages : « téléphone volé » ouvrait l'annuaire (C07-139).
  const whole = p?.partial === true && !s.loose;
  return s.exact || whole || (p?.shortened && !s.weak)
    ? [...rest, ...others, ...found]
    : [...others, ...rest, ...found];
}
