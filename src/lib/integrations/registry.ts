/**
 * Registre des connecteurs ALTAIR Connect (INTEGRATION_REGISTRY.md).
 * Règle : aucune capacité d'API n'est considérée comme acquise sans vérification
 * documentée (date, source, personne). `verification` reflète ce niveau.
 */
export type Verification = "verified" | "documented_unverified" | "unknown";

export interface ConnectorDef {
  provider: string;
  name: string;
  category: "Comptabilité" | "Caisse" | "Google" | "Réseaux sociaux" | "Paiement" | "Communication" | "Signature" | "IA" | "Réservation";
  priority: 1 | 2 | 3;
  phase: number;
  officialApi: string;
  verification: Verification;
  verificationNote: string;
  auth: string;
  dataScope: string;
  fallback: string | null;
  fallbackHref: string | null;
  docsUrl: string | null;
}

export const CONNECTORS: readonly ConnectorDef[] = [
  {
    provider: "pennylane", name: "Pennylane", category: "Comptabilité", priority: 1, phase: 2,
    officialApi: "API publique v2 (https://app.pennylane.com/api/external/v2), jeton d'entreprise avec droits « Lecture seule », pagination par curseur, 25 requêtes / 5 s.",
    verification: "documented_unverified",
    verificationNote: "Documentation lue le 28/11/2026 (pennylane.readme.io : création du jeton, scopes v2, pagination, limites). Connecteur en lecture seule livré en v0.28.0 (GET uniquement). Aucun appel réel effectué : chemins des listes et noms des champs à confirmer au premier jeton du Soleil d'Or (le statut de connexion affiché ci-dessus reflète le test réel).",
    auth: "Jeton d'entreprise Pennylane « Lecture seule » (API V2), chiffré AES-256-GCM dans ALTAIR. Abonnement Essentiel ou plus, accès administrateur.",
    dataScope: "Lecture : factures fournisseurs, factures clients, transactions bancaires (scopes supplier_invoices:readonly, customer_invoices:readonly, transactions:readonly). Aucune écriture.",
    fallback: "Connecter Pennylane (lecture seule)", fallbackHref: "/banque/pennylane",
    docsUrl: "https://pennylane.readme.io/docs/generating-my-api-token",
  },
  {
    provider: "cashpad", name: "Cashpad", category: "Caisse", priority: 1, phase: 2,
    officialApi: "Aucune API publique documentée trouvée. Intégrations tierces existantes (Pennylane, agrégateurs type Chift) : modalités et coûts non vérifiés.",
    verification: "unknown",
    verificationNote: "Revérifié le 29/11/2026 (docs Chift et Zenchef) : pas de documentation d'API publique ; identifiants délivrés par le support Cashpad ou le revendeur ; d'après Chift, commandes clôturées et clôtures de journée seulement, par périodes de 3 jours. Aucune hypothèse retenue dans le code.",
    auth: "Inconnue",
    dataScope: "Souhaité : tickets, lignes, TVA, paiements, remises, annulations, couverts, clôtures.",
    fallback: "Import CSV au format ALTAIR (opérationnel)", fallbackHref: "/ventes",
    docsUrl: null,
  },
  { provider: "gmail", name: "Gmail (envoi d'e-mails)", category: "Google", priority: 1, phase: 6, officialApi: "SMTP smtp.gmail.com:465 (TLS) avec un mot de passe d'application Google ; Gmail API (OAuth 2.0) non utilisée.", verification: "verified", verificationNote: "Vérifié le 28/11/2026 par un envoi réel depuis la production (e-mail de test reçu par le porteur). Lu le 28/11/2026 : mot de passe d'application de 16 caractères, réservé aux comptes avec validation en deux étapes, révoqué si le mot de passe Google change, « non recommandé » par Google (support.google.com/mail/answer/185833). Hôte et port SMTP (smtp.gmail.com:465) non retrouvés dans les pages d'aide lues : confirmés par ce test réel. Envoi seulement, aucune lecture de la boîte.", auth: "Mot de passe d'application (16 lettres), chiffré AES-256-GCM dans ALTAIR", dataScope: "Envoi : invitations, plannings, absences, signatures. Limite Gmail d'environ 500 e-mails par jour.", fallback: "Liens copiables à transmettre soi-même", fallbackHref: "/equipe/emails", docsUrl: "https://support.google.com/mail/answer/185833" },
  { provider: "google_calendar", name: "Google Calendar", category: "Google", priority: 2, phase: 6, officialApi: "Calendar API (OAuth 2.0).", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Événements.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/calendar" },
  { provider: "google_drive", name: "Google Drive", category: "Google", priority: 2, phase: 6, officialApi: "Drive API (OAuth 2.0).", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Fichiers autorisés.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/drive" },
  { provider: "google_business", name: "Google Business Profile", category: "Google", priority: 1, phase: 8, officialApi: "Business Profile APIs (accès soumis à demande auprès de Google).", verification: "documented_unverified", verificationNote: "L'accès aux API doit être demandé et approuvé par Google. Non demandé au 29/11/2026 : ALTAIR ne lit ni ne publie rien sur Google.", auth: "OAuth 2.0", dataScope: "Fiches, avis, horaires, publications selon accès.", fallback: "Avis saisis ou importés (CSV), réponses préparées à copier", fallbackHref: "/reputation", docsUrl: "https://developers.google.com/my-business" },
  { provider: "google_analytics", name: "Google Analytics", category: "Google", priority: 3, phase: 8, officialApi: "GA4 Data API.", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Audiences et conversions.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/analytics" },
  { provider: "google_search_console", name: "Google Search Console", category: "Google", priority: 3, phase: 8, officialApi: "Search Console API.", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Performances de recherche.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/webmaster-tools" },
  { provider: "meta", name: "Meta (Instagram, Facebook)", category: "Réseaux sociaux", priority: 2, phase: 8, officialApi: "Graph API (revue d'application Meta requise).", verification: "documented_unverified", verificationNote: "Nécessite une application Meta et une revue des permissions.", auth: "OAuth 2.0", dataScope: "Publications, commentaires, statistiques selon permissions.", fallback: "Préparation et export manuel", fallbackHref: null, docsUrl: "https://developers.facebook.com/docs/graph-api" },
  { provider: "whatsapp", name: "WhatsApp Business", category: "Communication", priority: 2, phase: 7, officialApi: "WhatsApp Business Platform (Cloud API).", verification: "documented_unverified", verificationNote: "Messages payants selon tarification Meta.", auth: "Jeton système", dataScope: "Messages modèles et conversations.", fallback: null, fallbackHref: null, docsUrl: "https://developers.facebook.com/docs/whatsapp" },
  { provider: "tiktok", name: "TikTok", category: "Réseaux sociaux", priority: 3, phase: 8, officialApi: "TikTok for Developers (Content Posting API soumise à audit).", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Publication selon audit.", fallback: "Export manuel", fallbackHref: null, docsUrl: "https://developers.tiktok.com" },
  { provider: "youtube", name: "YouTube", category: "Réseaux sociaux", priority: 3, phase: 8, officialApi: "YouTube Data API (quotas).", verification: "documented_unverified", verificationNote: "Non configuré.", auth: "OAuth 2.0", dataScope: "Vidéos, statistiques.", fallback: null, fallbackHref: null, docsUrl: "https://developers.google.com/youtube/v3" },
  { provider: "stripe", name: "Stripe (paiements)", category: "Paiement", priority: 2, phase: 7, officialApi: "API Stripe.", verification: "documented_unverified", verificationNote: "Choix du prestataire de paiement à valider (frais, acomptes, empreintes). Aucune dépense engagée.", auth: "Clés secrètes serveur", dataScope: "Paiements, acomptes, liens de paiement.", fallback: null, fallbackHref: null, docsUrl: "https://docs.stripe.com/api" },
  { provider: "thefork", name: "TheFork", category: "Réservation", priority: 2, phase: 7, officialApi: "Accès API réservé aux logiciels partenaires agréés par TheFork (à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 28/11/2026 : conditions de partenariat, coût et données accessibles à demander à TheFork. Aucun appel effectué, aucune hypothèse retenue dans le code.", auth: "Inconnue", dataScope: "Souhaité : réservations (création, modification, annulation), nombre de couverts, client.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "opentable", name: "OpenTable", category: "Réservation", priority: 3, phase: 7, officialApi: "Programme partenaire OpenTable (accès sur demande, à confirmer).", verification: "unknown", verificationNote: "Non vérifié au 28/11/2026 : conditions d'accès et coût à demander à OpenTable. Aucun appel effectué.", auth: "Inconnue", dataScope: "Souhaité : réservations et clients.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "digichef", name: "Digichef", category: "Réservation", priority: 3, phase: 7, officialApi: "Inconnue.", verification: "unknown", verificationNote: "Possibilités de connexion (API, export) non vérifiées au 28/11/2026.", auth: "Inconnue", dataScope: "À définir.", fallback: "Import d'un fichier exporté (à créer)", fallbackHref: null, docsUrl: null },
  { provider: "sms", name: "Prestataire SMS", category: "Communication", priority: 3, phase: 7, officialApi: "À choisir (prestataire européen de préférence).", verification: "unknown", verificationNote: "Prestataire non choisi.", auth: "—", dataScope: "Envoi de SMS transactionnels.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "telephony", name: "Prestataire téléphonique", category: "Communication", priority: 3, phase: 7, officialApi: "À choisir.", verification: "unknown", verificationNote: "Prestataire non choisi.", auth: "—", dataScope: "Appels, transferts (ALTAIR Voice).", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "esignature", name: "Signature électronique", category: "Signature", priority: 3, phase: 6, officialApi: "À choisir (prestataire qualifié eIDAS).", verification: "unknown", verificationNote: "Prestataire non choisi.", auth: "—", dataScope: "Signature de devis et contrats.", fallback: null, fallbackHref: null, docsUrl: null },
  { provider: "anthropic", name: "IA : Claude (Anthropic)", category: "IA", priority: 2, phase: 9, officialApi: "Messages API (SDK @anthropic-ai/sdk), modèle claude-opus-5-5, outils ALTAIR en lecture seule.", verification: "documented_unverified", verificationNote: "Documentation lue le 28/11/2026 : modèle, tarif (4 $ / 20 $ par million de jetons), repli automatique en cas de refus. Aucun appel réel depuis la production tant qu'aucune clé n'a été ajoutée. L'IA ne fait aucun calcul financier : elle lit les résultats des moteurs d'ALTAIR.", auth: "Clé API Anthropic collée dans ALTAIR, chiffrée AES-256-GCM", dataScope: "Questions posées et chiffres lus par les outils (droits de la personne).", fallback: "Écrans et rapports d'ALTAIR", fallbackHref: "/intelligence/reglages", docsUrl: "https://platform.claude.com/docs" },
];

export const VERIFICATION_LABEL: Record<Verification, string> = {
  verified: "API vérifiée",
  documented_unverified: "Documentée, accès non vérifié",
  unknown: "API non confirmée",
};
