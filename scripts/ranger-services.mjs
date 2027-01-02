#!/usr/bin/env node
/**
 * Rangement des services métier par domaine (lot 4 de l'audit du code, v0.524).
 * `src/lib/services/<nom>.ts` devient `src/lib/services/<domaine>/<nom>.ts` ; les imports sont réécrits partout.
 *
 * Usage :
 *   node scripts/ranger-services.mjs           déplace les fichiers encore à plat (git mv) et réécrit les imports
 *   node scripts/ranger-services.mjs --imports réécrit seulement les anciens chemins (branche ouverte avant le lot 4)
 * Le script est idempotent : le relancer ne change rien quand tout est déjà rangé.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** Domaine de chaque service. Un nouveau service va directement dans son dossier (un test l'impose). */
export const DOMAINES = {
  administratif:
    "administratif-achats administratif-activity administratif-annuaire administratif-board administratif-contenu administratif-documents administratif-entretien administratif-dossier administratif-ensemble administratif-lecture administratif-objectifs administratif-objectifs-envois administratif-paie administratif-postes administratif-qcm administratif-rappels administratif-registre administratif-registre-accidents administratif-registre-commun administratif-registre-equipements administratif-registre-pdf administratif-remises administratif-securite administratif-share administratif-ventes administratif-declaration administratif-fermetures administratif-formations administratif-partis administratif-secours administratif-arrivees administratif-rendus administratif-site",
  core: "assistance-guard double-geste audit audit-chain scope access alerte-permise auth notification-center notification-canaux notification-commun notification-doublons notification-rappel notification-reglages notification-equipe notification-envois notification-preferences notification-appareils notification-essai notification-modeles notification-settle notification-waiting connexions-coupees mail mail-envoi mail-perimes mail-adresse-corrigee mail-retours night-mails company-mail file-downloads sync-journal search search-commun search-personnes search-produits search-clientele search-pieces search-gestion search-haccp search-securite search-suivi search-suggest alerts alerts-common alerts-operations alerts-supply feedback edit-conflict search-more fichiers-recus telephone-perdu",
  account:
    "account account-closure account-closure-suites account-erasure accounts-setup ape-refresh changement-societe close-invites comparer-reglages company-autofill company-deletion connect establishment-comparison establishment-deletion establishment-deletion-suites establishment-groups export-archive-gate export-securite getting-started google-account login-devices members members-commun members-droits members-invitations members-transfert module-packs my-account profile-photo connected-devices onboarding organization-export owner-notices password-reset reprise-reglages security-alerts session-organization setup setup-autofill setup-guide signup structure structure-deletion-rights tablets tablets-arret tablet-people",
  haccp:
    "allergen-matrix hygiene-training-reminders evening-service haccp haccp-a-traiter haccp-access haccp-activite haccp-attente haccp-commun haccp-materiel haccp-temperatures haccp-livraisons haccp-livraisons-lecture haccp-alerts haccp-archive haccp-completeness haccp-conges-oublies haccp-cooling haccp-corrective haccp-corrective-auto haccp-corrective-commun haccp-corrective-rappels haccp-jours-ouverts haccp-daily haccp-daily-attendu haccp-daily-lectures haccp-dossier haccp-dossier-commun haccp-dossier-lecture haccp-dossier-synthese haccp-dossier-registres haccp-dossier-suivis haccp-dossier-annexes haccp-false-gaps haccp-fiches-pdf haccp-group haccp-history haccp-history-suivis haccp-import haccp-import-file haccp-import-relecture haccp-inspector-share haccp-lot-search haccp-now haccp-period-summary haccp-opened haccp-pannes-sonde haccp-personnel haccp-pms haccp-routines haccp-routines-commun haccp-nettoyage-plan haccp-nettoyage-releves haccp-listes-controle haccp-huiles haccp-homonymes haccp-seal haccp-sensors haccp-sorties haccp-starter haccp-thermometers haccp-trace haccp-trace-temperatures haccp-trace-lecture haccp-trace-commun haccp-visite-blanche haccp-weekly kitchen-labels lab-sampling pest-control photo-proof product-recalls reception-haccp reglages-jour reglages-passes sensor-watch staff-meals stock-expiry stock-expiry-auto stock-expiry-transfer haccp-suivis-retard",
  purchasing:
    "deja-servi delivery-alerts express-count fee-rules food-cost inventory-import menu-engineering order-catalog order-control order-groups order-habits order-mail order-planning order-templates orders orders-commun orders-controle orders-envoi orders-lecture orders-reception price-import price-list-inbox price-list-inbox-traitement price-list-inbox-recues price-list-inbox-commun price-requests price-requests-suivi price-requests-reponses price-requests-commun price-rise-alerts price-rises product-content-unit produits-tenus product-photo-library product-photo-lot product-photo-lot-rules product-photo-store product-photos products products-commun stocks-niveaux stocks-mouvements stocks-pertes purchase-budgets purchase-cart purchase-dashboard purchase-families purchase-settings purchases purchases-commun purchases-fournisseurs purchases-analyse purchases-read recipe-categories recipe-doses recipe-import recipe-nutrition recipes recipes-lecture recipes-graphe recipes-couts recipes-commun sales-recipes set-menus stock stock-prix stock-consommation stock-commun stock-entry-date stock-transfer-moves stock-transfers supplier-control supplier-control-commun supplier-control-ecarts supplier-control-factures supplier-customer-refs supplier-deletion supplier-directory supplier-import supplier-offers supplier-offers-commun supplier-offers-comparaison supplier-offers-lecture supplier-offers-prix supplier-package supplier-payment-notices supplier-rating supplier-usage theoretical-stock valuation template-packs price-rise-notices uninvoiced-deliveries product-vat-fill recipe-prints ecart-stock-chiffres ecart-stock-commun ecart-stock-lignes avis-paiement-reprise",
  team: "advance-attestation alertes-salarie avenant-temporaire auto-planning clock clock-commun clock-preuves clock-qr clock-hors-ligne clock-tableaux clock-corrections clock-validation clock-telephone contract-terms contract-trames dpae dpae-login depart-annonce emargement employee-exit employee-file employee-homes employee-move employee-space employee-commun employee-mon-planning employee-fichiers employee-demandes employee-acces employee-invitations expected-shifts file-encryption employee-transfer hour-bank hr-documents internships hr-documents-commun hr-documents-contrats hr-documents-disponibles hr-documents-heures hr-documents-saisies hr-dossier hr-employeur lateness leave mineur-tard missed-clock missed-out mutation-alertes own-password my-counters my-employee my-money payroll payroll-bonuses payroll-cost payroll-cost-heures payroll-cost-lectures payroll-cost-taux payroll-deductions payroll-legal payroll-tracking payslip-batches payslip-check planning planning-shifts-commun planning-publication planning-absences planning-commun planning-cumuls planning-export-mois planning-impression planning-month planning-notices planning-rapide planning-remplacant planning-retablir planning-semaine planning-semaine-alertes planning-semaine-lectures planning-semaine-salaries planning-signatures planning-signatures-salarie planning-signatures-commun planning-signatures-auto planning-strip planning-validation presence-sheet request-reminders rest-settings rh-deadlines rh-inspection rh-lock rh-overview rh-payroll server-productivity signatures signatures-commun signatures-rappels signatures-signataire team team-commun team-contrats team-depart team-development team-lecture team-waiting transport transport-commun transport-relances transport-salarie sick-return student-hours trial-renewals preuves-pointage holiday-rights payroll-lectures payroll-salarie my-data-copy rh-suivi-lectures rh-suivi-planning rh-suivi-salarie my-clock-days planning-absence-suite tell-missing-out payroll-cost-morceaux absence-reponse planning-apres-depart papiers-depart absence-ailleurs arrets-envoyes my-payslip-month rappel-service report-pointages annonce-retard pause-oubliee planning-shifts-absents planning-collegue planning-ailleurs planning-strip-ailleurs planning-import planning-hors",
  finance:
    "accounting-balance accounting-ledger admin-calendar treasury-reminders pennylane-changes bank-operations customer-invoices invoice-detail pennylane-lists bank bank-commun bank-mouvements bank-releves bank-tresorerie bank-tresorerie-chiffres bank-tresorerie-factures bank-tresorerie-sorties bank-tresorerie-ventes budget business-docs business-docs-lecture business-docs-export business-docs-commun cashpad cash-position cash-position-commun cash-position-solde cash-position-ventes cash-position-mouvements cash-position-echeances cash-position-tva cash-position-habitudes cash-position-chiffres cash-position-alertes credit-auto credit-receipts credit-requests credit-requests-propositions credit-requests-photos credit-requests-lecture credit-requests-commun credit-request-pdf expenses fixed-assets fixed-charges forecast forecast-calendar goal-pace invoice-board money-export month-close payables pennylane pennylane-commun pennylane-connexion pennylane-societe pennylane-reprise pennylane-synchro pennylane-apercu pennylane-categories pennylane-diagnostic pennylane-matches pennylane-prices pennylane-write pennylane-write-commun pennylane-write-banque pennylane-write-commandes pennylane-write-creation pennylane-write-ventes period-close period-guard pre-bilan profit sales sales-detail sales-history sales-import-profiles sales-settings strategy subscriptions purchases-short month-close-annee month-close-commun month-close-controles month-close-lectures month-close-ligne bank-periode",
  marketing:
    "marketing-files group-bookings commercial lead-clients google-booking-button google-business google-avis-changements google-avis-enregistrement google-avis-lecture google-connection connexion-arretee google-fiche google-fiche-deplacee google-fiche-edit google-listing-photos google-moderation google-posts google-posts-commun google-posts-reglages google-posts-brouillons google-posts-visuels google-posts-envoi post-facts google-review-cleanup loyalty loyalty-cards marketing newsletter-renvoi media photo-prevue photos-coupees reply-keywords review-photos reputation reputation-reponses reputation-regles reputation-reglages reputation-lecture reputation-comparaison reputation-commun reputation-attribution reputation-alertes reputation-policy review-autopublish review-card review-platforms seo social social-commun social-reglages social-connexion social-page social-page-changee social-images social-envoi social-auto social-suivi social-remettre social-acces social-insights social-video social-video-suivi studio today a-reprendre monthly-report attribution group-campaigns ads deja-annonce visibility wallet-close whatsapp altair-pdf keywords presence social-engagement xiaohongshu xiaohongshu-auto xiaohongshu-commun xiaohongshu-publications avis-auto-actions avis-auto-anciens avis-auto-arret avis-auto-commun avis-auto-programmation avis-auto-publication google-posts-en-ligne social-en-ligne",
  reservations:
    "a-venir booking-channels customer-analytics customers customers-commun customers-doublons customers-effacement floor-plan online-booking partner-bookings reservation-self-service reservations reservations-agenda reservations-commun reservations-fermetures reservations-groupes reservations-salle reservations-services reservations-google visits waitlist waitlist-offer",
  compliance:
    "accident-stops audit-journal journal-retour compliance compliance-duerp compliance-duerp-versions compliance-duerp-saisie compliance-duerp-modele compliance-duerp-commun compliance-postings compliance-share compliance-sos demenagement duerp-changements dish-quality maintenance maintenance-commun maintenance-etat maintenance-interventions maintenance-lecture maintenance-signalements maintenance-contacts maintenance-gaps maintenance-repairs maintenance-repairs-commun maintenance-couts maintenance-devis maintenance-factures maintenance-passages maintenance-suivi maintenance-visite privacy privacy-commun privacy-export-commun privacy-export-mots privacy-export-salarie privacy-export-salarie-travail privacy-export-salarie-parcours privacy-export-salarie-fichiers privacy-export-client privacy-export-client-demandes privacy-export-client-fidelite registers registers-lecture registers-corrections registers-controles registers-commun retention sensitive-views textes-effaces registers-dernieres",
  steering:
    "ai-budget automation-drafts automation-triggers automations context-data dashboard dashboard-layout home-figures home-prefs home-setup home-todo home-todo-lecture home-todo-equipe home-todo-haccp home-todo-achats home-todo-administratif home-todo-marketing home-todo-finance ialtair ialtair-base ialtair-echange ialtair-lecture ialtair-corrections ialtair-consignes ialtair-gestes ialtair-portee ialtair-reponse ialtair-conclusion ialtair-reponseurs ialtair-exemples ialtair-limites ialtair-sites ialtair-sujets ialtair-suites ialtair-periodes ialtair-conversations ialtair-finance-commun ialtair-ventes ialtair-couverts ialtair-ventes-detail ialtair-tva ialtair-resultat ialtair-postes ialtair-charges ialtair-tresorerie ialtair-previsions ialtair-achats ialtair-caisse ialtair-calculs ialtair-calculs-rythme ialtair-calculs-periodes ialtair-calculs-palmares ialtair-calculs-objectifs ialtair-calculs-commun ialtair-commun ialtair-dehors ialtair-embauche ialtair-fermetures ialtair-finance ialtair-hygiene ialtair-liaisons ialtair-mesures ialtair-mois ialtair-oubli ialtair-pdf ialtair-personne ialtair-precision ialtair-presence ialtair-presence-reservations ialtair-presence-repos ialtair-presence-pointages ialtair-presence-commun ialtair-presence-absences ialtair-produits ialtair-projets ialtair-rh ialtair-securite ialtair-serveurs ialtair-services-jours ialtair-seuils ialtair-suivi ialtair-synthese ialtair-terrain ialtair-terrain-stock ialtair-terrain-haccp ialtair-terrain-equipe ialtair-terrain-commun ialtair-terrain-avis ialtair-terrain-achats public-data reporting reporting-commun reporting-entrees reporting-resultat reporting-ventes service-briefing tasks weather ialtair-comptable ialtair-clients ialtair-clotures ialtair-prevention ialtair-reparations ialtair-materiel ialtair-depanneurs ialtair-reparees ialtair-passages ialtair-plateformes automation-state ialtair-registres ialtair-registres-commun ialtair-registres-suivis ialtair-registres-equipe ialtair-registres-groupe ialtair-registres-controle ialtair-registres-nommes ialtair-registres-passes home-todo-alertes ialtair-abonnements",
  billing:
    "accounts billing-admin billing-run collections einvoices invoice-export invoice-pdf invoices offer revenue settings subscription trials",
  platform:
    "admin-journal adresses-refusees client-list client-measures data-room promotion db-cube db-explorer db-guard db-speed journal-recherche platform platform-accounts platform-admin platform-feedback platform-catalog platform-catalog-common platform-catalog-suppliers catalogue-commun catalogue-comptes catalogue-copie catalogue-masquage catalogue-report platform-costs platform-family-icons platform-incidents platform-price-list platform-settings public-sources security-overview supervision team-notice",
};

const ROOT = process.cwd();
const DIR = "src/lib/services";
const DOMAINE = new Map(Object.entries(DOMAINES).flatMap(([d, noms]) => noms.split(/\s+/).map((n) => [n, d])));

/** Fichiers à réécrire : code, tests, scripts et documentation suivis par git. Le schéma de la base appartient à son propre
 * chantier ; l'historique (CHANGELOG, DECISIONS, KNOWN_ISSUES) garde les chemins de l'époque. */
const EXCLUS = new Set(["CHANGELOG.md", "DECISIONS.md", "KNOWN_ISSUES.md"]);
const fichiers = () =>
  execFileSync("git", ["ls-files"], { encoding: "utf8" })
    .split("\n")
    .filter(
      (f) =>
        /\.(ts|tsx|mts|mjs|md)$/.test(f) && !EXCLUS.has(f) && !f.startsWith("drizzle/") && existsSync(join(ROOT, f)),
    );

function deplacer() {
  let n = 0;
  for (const nom of readdirSync(join(ROOT, DIR))) {
    if (!nom.endsWith(".ts")) continue;
    const base = nom.slice(0, -3);
    const d = DOMAINE.get(base);
    if (!d) throw new Error(`Service sans domaine : ${base} (ajoutez-le à DOMAINES)`);
    mkdirSync(join(ROOT, DIR, d), { recursive: true });
    execFileSync("git", ["mv", `${DIR}/${nom}`, `${DIR}/${d}/${nom}`]);
    n++;
  }
  return n;
}

function reecrire() {
  const nouveau = (base) => (DOMAINE.has(base) ? `${DOMAINE.get(base)}/${base}` : null);
  let n = 0;
  for (const f of fichiers()) {
    const avant = readFileSync(join(ROOT, f), "utf8");
    let s = avant.replace(/@\/lib\/services\/([a-z0-9-]+)(?=["'`])/g, (m, base) =>
      nouveau(base) ? `@/lib/services/${nouveau(base)}` : m,
    );
    s = s.replace(/src\/lib\/services\/([a-z0-9-]+)(?=\.ts|[`'")\s]|$)/gm, (m, base) =>
      nouveau(base) ? `src/lib/services/${nouveau(base)}` : m,
    );
    if (f.startsWith(`${DIR}/`))
      s = s.replace(/(["'])\.\/([a-z0-9-]+)\1/g, (m, q, base) =>
        nouveau(base) ? `${q}@/lib/services/${nouveau(base)}${q}` : m,
      );
    if (s !== avant) {
      writeFileSync(join(ROOT, f), s);
      n++;
    }
  }
  return n;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const importsSeulement = process.argv.includes("--imports");
  const deplaces = importsSeulement ? 0 : deplacer();
  const reecrits = reecrire();
  console.log(`Services déplacés : ${deplaces}. Fichiers réécrits : ${reecrits}.`);
  if (!existsSync(join(ROOT, DIR, "core", "audit.ts")))
    console.log(
      "Attention : src/lib/services/core/audit.ts introuvable (lancer sans --imports sur une branche à jour).",
    );
}
