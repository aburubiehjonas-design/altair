/**
 * Registre des connecteurs ALTAIR Connect (INTEGRATION_REGISTRY.md).
 * Règle : aucune capacité d'API n'est considérée comme acquise sans vérification
 * documentée (date, source, personne). `verification` reflète ce niveau.
 */
export type Verification = "verified" | "documented_unverified" | "unknown";

/** Familles du filtre de /connect (étape « Vos logiciels » de la mise en route). */
export const CONNECTOR_FAMILIES = [
  { code: "caisse", label: "Caisse" },
  { code: "comptabilite", label: "Comptabilité" },
  { code: "banque", label: "Banque et paiement" },
  { code: "email", label: "E-mail et messages" },
  { code: "reservation", label: "Réservation et livraison" },
  { code: "reseaux", label: "Réseaux sociaux et avis" },
  { code: "autres", label: "Autres outils" },
] as const;
export type ConnectorFamily = (typeof CONNECTOR_FAMILIES)[number]["code"];

export interface ConnectorDef {
  provider: string;
  name: string;
  category: "Comptabilité" | "Caisse" | "Google" | "Réseaux sociaux" | "Paiement" | "Communication" | "Signature" | "IA" | "Réservation" | "Banque" | "Livraison" | "Capteurs";
  family: ConnectorFamily;
  /** Accès à demander à l'éditeur (application, revue, compte partenaire ou agrément) avant toute connexion. */
  accessRequired?: true;
  priority: 1 | 2 | 3;
  phase: number;
  officialApi: string;
  verification: Verification;
  verificationNote: string;
  /** Où l'information a été vérifiée (documentation officielle, appel réel, ou constat qu'aucune source n'a été consultée). */
  source: string;
  /** Date de la dernière vérification de cette fiche (AAAA-MM-JJ). */
  checkedOn: string;
  auth: string;
  dataScope: string;
  fallback: string | null;
  fallbackHref: string | null;
  docsUrl: string | null;
}

export const CONNECTORS: readonly ConnectorDef[] = [
  {
    provider: "pennylane", family: "comptabilite", name: "Pennylane", category: "Comptabilité", priority: 1, phase: 2,
    officialApi: "API publique v2 (https://app.pennylane.com/api/external/v2), jeton d'entreprise avec droits « Lecture seule », pagination par curseur, 25 requêtes / 5 s.",
    verification: "documented_unverified",
    verificationNote: "Documentation lue le 28/11/2026 (pennylane.readme.io : création du jeton, scopes v2, pagination, limites). Connecteur en lecture seule livré en v0.28.0 (GET uniquement). Aucun appel réel effectué : chemins des listes et noms des champs à confirmer au premier jeton du Soleil d'Or (le statut de connexion affiché ci-dessus reflète le test réel).",
    source: "pennylane.readme.io (generating-my-api-token, v2-scopes, using-cursor-based-pagination, rate-limiting-1)", checkedOn: "2026-11-28",
    auth: "Jeton d'entreprise Pennylane « Lecture seule » (API V2), chiffré AES-256-GCM dans ALTAIR. Abonnement Essentiel ou plus, accès administrateur.",
    dataScope: "Lecture : factures fournisseurs, factures clients, transactions bancaires (scopes supplier_invoices:readonly, customer_invoices:readonly, transactions:readonly). Aucune écriture.",
    fallback: "Connecter Pennylane (lecture seule)", fallbackHref: "/banque/pennylane",
    docsUrl: "https://pennylane.readme.io/docs/generating-my-api-token",
  },
  {
    provider: "cashpad", family: "caisse", name: "Cashpad", category: "Caisse", priority: 1, phase: 2,
    officialApi: "Aucune API publique documentée trouvée. Intégrations tierces existantes (Pennylane, agrégateurs type Chift) : modalités et coûts non vérifiés.",
    verification: "unknown",
    verificationNote: "Revérifié le 29/11/2026 (docs Chift et Zenchef) : pas de documentation d'API publique ; identifiants délivrés par le support Cashpad ou le revendeur ; d'après Chift, commandes clôturées et clôtures de journée seulement, par périodes de 3 jours. Aucune hypothèse retenue dans le code.",
    source: "docs.chift.eu (connectors/pos/cashpad), help.zenchef.com « Cashpad », page d'intégration Cashpad sur pennylane.com", checkedOn: "2026-11-29",
    auth: "Inconnue",
    dataScope: "Souhaité : tickets, lignes, TVA, paiements, remises, annulations, couverts, clôtures.",
    fallback: "Import CSV au format pivot ALTAIR v1 ou v2 enrichi (opérationnel ; aucune hypothèse sur l'export natif Cashpad)", fallbackHref: "/ventes",
    docsUrl: null,
  },
  { provider: "gmail", family: "email", name: "Gmail (envoi d'e-mails)", category: "Google", priority: 1, phase: 6, officialApi: "SMTP smtp.gmail.com:465 (TLS) avec un mot de passe d'application Google ; Gmail API (OAuth 2.0) non utilisée.", verification: "verified", verificationNote: "Vérifié le 28/11/2026 par un envoi réel depuis la production (e-mail de test reçu par le porteur). Lu le 28/11/2026 : mot de passe d'application de 16 caractères, réservé aux comptes avec validation en deux étapes, révoqué si le mot de passe Google change, « non recommandé » par Google (support.google.com/mail/answer/185833). Hôte et port SMTP (smtp.gmail.com:465) non retrouvés dans les pages d'aide lues : confirmés par ce test réel. Envoi seulement, aucune lecture de la boîte.", source: "Envoi réel depuis la production (e-mail de test reçu) ; support.google.com/mail/answer/185833", checkedOn: "2026-11-28", auth: "Mot de passe d'application (16 lettres), chiffré AES-256-GCM dans ALTAIR", dataScope: "Envoi : invitations, plannings, absences, signatures. Limite Gmail d'environ 500 e-mails par jour.", fallback: "Liens copiables à transmettre soi-même", fallbackHref: "/equipe/emails", docsUrl: "https://support.google.com/mail/answer/185833" },
  { provider: "google_calendar", family: "autres", accessRequired: true, name: "Google Calendar", category: "Google", priority: 2, phase: 6, officialApi: "Calendar API (OAuth 2.0).", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Événements.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/calendar" },
  { provider: "google_drive", family: "autres", accessRequired: true, name: "Google Drive", category: "Google", priority: 2, phase: 6, officialApi: "Drive API (OAuth 2.0).", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Fichiers autorisés.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/drive" },
  { provider: "google_business", family: "reseaux", accessRequired: true, name: "Google Business Profile", category: "Google", priority: 1, phase: 8, officialApi: "Business Profile APIs (accès soumis à demande auprès de Google).", verification: "documented_unverified", verificationNote: "L'accès aux API doit être demandé et approuvé par Google : accès toujours à demander par le porteur au 30/11/2026 ; ALTAIR ne lit ni ne publie rien sur Google (réponses préparées par modèle, jamais publiées).", source: "Aucun accès demandé à Google : rien n'est lu ni publié (developers.google.com/my-business)", checkedOn: "2026-11-30", auth: "OAuth 2.0", dataScope: "Fiches, avis, horaires, publications selon accès.", fallback: "Avis saisis ou importés (CSV), réponses préparées par modèle à copier, règles de réponse et alertes internes", fallbackHref: "/reputation", docsUrl: "https://developers.google.com/my-business" },
  { provider: "google_analytics", family: "autres", accessRequired: true, name: "Google Analytics", category: "Google", priority: 3, phase: 8, officialApi: "GA4 Data API.", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Audiences et conversions.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/analytics" },
  { provider: "google_search_console", family: "autres", accessRequired: true, name: "Google Search Console", category: "Google", priority: 3, phase: 8, officialApi: "Search Console API.", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Performances de recherche.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/webmaster-tools" },
  { provider: "meta", family: "reseaux", accessRequired: true, name: "Meta (Instagram, Facebook)", category: "Réseaux sociaux", priority: 2, phase: 8, officialApi: "Graph API (revue d'application Meta requise).", verification: "documented_unverified", verificationNote: "Nécessite une application Meta et une revue des permissions : application Meta à créer par le porteur (toujours demandé au 30/11/2026) ; rien n'est lu ni publié sur Facebook ou Instagram.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-30", auth: "OAuth 2.0", dataScope: "Publications, commentaires, statistiques selon permissions.", fallback: "Préparation et export manuel", fallbackHref: null, docsUrl: "https://developers.facebook.com/docs/graph-api" },
  { provider: "whatsapp", family: "email", accessRequired: true, name: "WhatsApp Business", category: "Communication", priority: 2, phase: 7, officialApi: "WhatsApp Business Platform (Cloud API).", verification: "documented_unverified", verificationNote: "Messages payants selon tarification Meta.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "Jeton système", dataScope: "Messages modèles et conversations.", fallback: null, fallbackHref: null, docsUrl: "https://developers.facebook.com/docs/whatsapp" },
  { provider: "tiktok", family: "reseaux", accessRequired: true, name: "TikTok", category: "Réseaux sociaux", priority: 3, phase: 8, officialApi: "TikTok for Developers (Content Posting API soumise à audit).", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Publication selon audit.", fallback: "Export manuel", fallbackHref: null, docsUrl: "https://developers.tiktok.com" },
  { provider: "youtube", family: "reseaux", accessRequired: true, name: "YouTube", category: "Réseaux sociaux", priority: 3, phase: 8, officialApi: "YouTube Data API (quotas).", verification: "documented_unverified", verificationNote: "Non configuré.", source: "Aucune documentation relue : état « non configuré » constaté dans ALTAIR (aucun accès demandé, aucun appel).", checkedOn: "2026-11-29", auth: "OAuth 2.0", dataScope: "Vidéos, statistiques.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/youtube/v3" },
  { provider: "stripe", family: "banque", accessRequired: true, name: "Stripe (paiements)", category: "Paiement", priority: 2, phase: 7, officialApi: "API Stripe.", verification: "documented_unverified", verificationNote: "Choix du prestataire de paiement à valider (frais, acomptes, empreintes). Aucune dépense engagée.", source: "Aucun prestataire choisi ni compte ouvert (aucune dépense engagée).", checkedOn: "2026-11-29", auth: "Clés secrètes serveur", dataScope: "Paiements, acomptes, liens de paiement.", fallback: null, fallbackHref: null, docsUrl: "https://docs.stripe.com/api" },
  { provider: "thefork", family: "reservation", name: "TheFork", category: "Réservation", priority: 2, phase: 7, officialApi: "Accès API réservé aux logiciels partenaires agréés par TheFork (à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 28/11/2026 : conditions de partenariat, coût et données accessibles à demander à TheFork. Aucun appel effectué, aucune hypothèse retenue dans le code.", source: "Aucune documentation publique consultée : conditions de partenariat à demander à TheFork.", checkedOn: "2026-11-28", auth: "Inconnue", dataScope: "Souhaité : réservations (création, modification, annulation), nombre de couverts, client.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "opentable", family: "reservation", name: "OpenTable", category: "Réservation", priority: 3, phase: 7, officialApi: "Programme partenaire OpenTable (accès sur demande, à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 28/11/2026 : conditions d'accès et coût à demander à OpenTable. Aucun appel effectué.", source: "Aucune documentation publique consultée : conditions d'accès à demander à OpenTable.", checkedOn: "2026-11-28", auth: "Inconnue", dataScope: "Souhaité : réservations et clients.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "digichef", family: "reservation", name: "Digichef", category: "Réservation", priority: 3, phase: 7, officialApi: "Inconnue.", verification: "unknown", verificationNote: "Possibilités de connexion (API, export) non vérifiées au 28/11/2026.", source: "Aucune documentation consultée : possibilités de connexion à demander à Digichef.", checkedOn: "2026-11-28", auth: "Inconnue", dataScope: "À définir.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "sms", family: "email", name: "Prestataire SMS", category: "Communication", priority: 3, phase: 7, officialApi: "À choisir (prestataire européen de préférence).", verification: "unknown", verificationNote: "Prestataire non choisi.", source: "Aucun prestataire choisi.", checkedOn: "2026-11-29", auth: "—", dataScope: "Envoi de SMS transactionnels.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "telephony", family: "email", name: "Prestataire téléphonique", category: "Communication", priority: 3, phase: 7, officialApi: "À choisir.", verification: "unknown", verificationNote: "Prestataire non choisi.", source: "Aucun prestataire choisi.", checkedOn: "2026-11-29", auth: "—", dataScope: "Appels, transferts (ALTAIR Voice).", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "esignature", family: "autres", name: "Signature électronique", category: "Signature", priority: 3, phase: 6, officialApi: "À choisir (prestataire qualifié eIDAS).", verification: "unknown", verificationNote: "Prestataire non choisi.", source: "Aucun prestataire choisi.", checkedOn: "2026-11-29", auth: "—", dataScope: "Signature de devis et contrats.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "anthropic", family: "autres", name: "IA : Claude (Anthropic)", category: "IA", priority: 2, phase: 9, officialApi: "Messages API (SDK @anthropic-ai/sdk), modèle claude-opus-5-5, outils ALTAIR en lecture seule.", verification: "documented_unverified", verificationNote: "Documentation lue le 28/11/2026 : modèle, tarif (4 $ / 20 $ par million de jetons), repli automatique en cas de refus. Aucun appel réel depuis la production tant qu'aucune clé n'a été ajoutée. L'IA ne fait aucun calcul financier : elle lit les résultats des moteurs d'ALTAIR.", source: "platform.claude.com/docs (modèle, tarifs, refus) ; aucun appel réel faute de clé.", checkedOn: "2026-11-28", auth: "Clé API Anthropic collée dans ALTAIR, chiffrée AES-256-GCM", dataScope: "Questions posées et chiffres lus par les outils (droits de la personne).", fallback: "Écrans et rapports d'ALTAIR", fallbackHref: "/intelligence/reglages", docsUrl: "https://platform.claude.com/docs" },
  { provider: "bank_aggregator", family: "banque", name: "Banque (connexion directe)", category: "Banque", priority: 2, phase: 7, officialApi: "Agrégateur bancaire DSP2 à choisir (aucun prestataire retenu).", verification: "unknown", verificationNote: "Aucun agrégateur choisi ni contacté au 29/11/2026 (K-072) : ALTAIR ne lit aucun compte bancaire directement. Le choix et son coût attendent l'accord du porteur.", source: "Aucun agrégateur choisi ni contacté (K-072).", checkedOn: "2026-11-29", auth: "—", dataScope: "Souhaité : soldes et opérations des comptes professionnels.", fallback: "Import des relevés bancaires (opérationnel)", fallbackHref: "/banque/import", docsUrl: null },
  { provider: "uber_eats", family: "reservation", name: "Uber Eats", category: "Livraison", priority: 3, phase: 7, officialApi: "Inconnue (accès réservé aux partenaires, à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 29/11/2026 : aucune documentation consultée, aucun appel effectué, aucune hypothèse retenue dans le code.", source: "Aucune documentation consultée, aucun appel.", checkedOn: "2026-11-29", auth: "Inconnue", dataScope: "Souhaité : commandes, chiffre d'affaires et commissions de livraison.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "deliveroo", family: "reservation", name: "Deliveroo", category: "Livraison", priority: 3, phase: 7, officialApi: "Inconnue (accès réservé aux partenaires, à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 29/11/2026 : aucune documentation consultée, aucun appel effectué, aucune hypothèse retenue dans le code.", source: "Aucune documentation consultée, aucun appel.", checkedOn: "2026-11-29", auth: "Inconnue", dataScope: "Souhaité : commandes, chiffre d'affaires et commissions de livraison.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "haccp_sensors", family: "autres", name: "Sondes de température (HACCP)", category: "Capteurs", priority: 2, phase: 5, officialApi: "Point d'entrée ALTAIR générique : POST /api/haccp/sondes, en-tête « Authorization: Bearer <jeton de la sonde> », corps JSON { \"temperature\": \"3.4\" } (texte ou nombre, °C). Aucune API de fabricant utilisée.", verification: "documented_unverified", verificationNote: "Construit en v0.100 et testé avec des appels simulés (tests automatiques). Aucun fabricant de sonde choisi ni vérifié au 30/11/2026 : il faut une passerelle capable d'envoyer une requête HTTPS avec un en-tête (à confirmer sur la documentation du fabricant choisi, sans achat sans l'accord du porteur).", source: "Code ALTAIR (src/app/api/haccp/sondes/route.ts) ; aucune documentation de fabricant consultée.", checkedOn: "2026-11-30", auth: "Un jeton par sonde, créé dans HACCP › Sondes, montré une seule fois, empreinte SHA-256 seule en base", dataScope: "Température des frigos, chambres froides et congélateurs ; mesures hors plage ouvertes au registre des actions correctives.", fallback: "Relevés de température sur téléphone (opérationnel)", fallbackHref: "/haccp/releves", docsUrl: null },
];

export const VERIFICATION_LABEL: Record<Verification, string> = {
  verified: "API vérifiée",
  documented_unverified: "Documentée, accès non vérifié",
  unknown: "API non confirmée",
};

/**
 * État honnête affiché sur chaque carte de /connect : jamais « connecté » sans test réel.
 * vérifié = appel réel réussi ; à vérifier = documenté, connexion possible mais jamais testée ;
 * accès requis = documenté, accès à demander à l'éditeur ; non disponible = API non confirmée.
 */
export type Availability = "verified" | "to_verify" | "access_required" | "unavailable";
export const AVAILABILITY_LABEL: Record<Availability, string> = {
  verified: "Vérifié", to_verify: "À vérifier", access_required: "Accès requis", unavailable: "Non disponible",
};
export function connectorAvailability(c: ConnectorDef): Availability {
  if (c.verification === "verified") return "verified";
  if (c.verification === "unknown") return "unavailable";
  return c.accessRequired ? "access_required" : "to_verify";
}
export const isConnectorFamily = (v: string | null | undefined): v is ConnectorFamily => CONNECTOR_FAMILIES.some((f) => f.code === v);
