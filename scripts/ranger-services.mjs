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
    "administratif-achats administratif-activity administratif-annuaire administratif-board administratif-contenu administratif-documents administratif-entretien administratif-dossier administratif-ensemble administratif-lecture administratif-objectifs administratif-objectifs-envois administratif-paie administratif-postes administratif-qcm administratif-rappels administratif-registre administratif-securite administratif-share administratif-ventes",
  core: "assistance-guard double-geste audit audit-chain scope access auth notification-center notification-settle connexions-coupees mail night-mails company-mail file-downloads sync-journal search search-suggest alerts alerts-common alerts-operations alerts-supply feedback edit-conflict search-more",
  account:
    "account account-closure account-erasure accounts-setup ape-refresh close-invites company-autofill company-deletion connect establishment-comparison establishment-deletion establishment-groups export-archive-gate getting-started google-account login-devices members module-packs my-account profile-photo connected-devices onboarding organization-export owner-notices password-reset security-alerts session-organization setup setup-autofill setup-guide signup structure structure-deletion-rights tablets",
  haccp:
    "allergen-matrix evening-service haccp haccp-access haccp-alerts haccp-archive haccp-completeness haccp-cooling haccp-corrective haccp-daily haccp-dossier haccp-false-gaps haccp-group haccp-history haccp-import haccp-import-file haccp-inspector-share haccp-lot-search haccp-now haccp-period-summary haccp-opened haccp-personnel haccp-pms haccp-routines haccp-seal haccp-sensors haccp-starter haccp-thermometers haccp-trace haccp-visite-blanche haccp-weekly kitchen-labels lab-sampling pest-control photo-proof product-recalls reception-haccp staff-meals stock-expiry stock-expiry-auto",
  purchasing:
    "delivery-alerts express-count fee-rules food-cost inventory-import menu-engineering order-catalog order-control order-groups order-habits order-mail order-planning order-templates orders price-import price-list-inbox price-requests price-rise-alerts price-rises product-content-unit product-photo-library product-photo-lot product-photo-lot-rules product-photo-store product-photos products purchase-budgets purchase-cart purchase-dashboard purchase-families purchase-settings purchases purchases-read recipe-categories recipe-import recipe-nutrition recipes sales-recipes set-menus stock stock-transfer-moves stock-transfers supplier-control supplier-customer-refs supplier-deletion supplier-directory supplier-import supplier-offers supplier-package supplier-payment-notices supplier-rating theoretical-stock valuation",
  team: "advance-attestation auto-planning clock contract-trames dpae dpae-login emargement employee-exit employee-file employee-homes employee-move employee-space expected-shifts file-encryption employee-transfer hour-bank hr-documents lateness leave missed-clock own-password my-counters my-employee my-money payroll payroll-bonuses payroll-cost payroll-deductions payroll-tracking payslip-batches payslip-check planning planning-month planning-notices planning-signatures planning-strip presence-sheet rest-settings rh-inspection rh-lock rh-overview rh-payroll server-productivity signatures team team-development team-waiting transport",
  finance:
    "accounting-balance accounting-ledger admin-calendar pennylane-changes bank-operations customer-invoices invoice-detail pennylane-lists bank budget business-docs cashpad cash-position credit-auto credit-receipts credit-requests expenses fixed-assets fixed-charges forecast forecast-calendar invoice-board money-export month-close payables pennylane pennylane-categories pennylane-diagnostic pennylane-matches pennylane-prices pennylane-write period-close period-guard pre-bilan profit sales sales-detail sales-history sales-import-profiles sales-settings strategy subscriptions",
  marketing:
    "marketing-files group-bookings commercial google-booking-button google-business google-connection google-fiche google-fiche-edit google-listing-photos google-moderation google-posts google-review-cleanup loyalty loyalty-cards marketing media reply-keywords review-photos reputation reputation-policy review-autopublish review-card review-platforms seo social social-suivi social-insights social-video studio today monthly-report attribution group-campaigns ads visibility whatsapp altair-pdf keywords presence social-engagement xiaohongshu",
  reservations:
    "booking-channels customer-analytics customers floor-plan online-booking partner-bookings reservation-self-service reservations reservations-google visits waitlist waitlist-offer",
  compliance:
    "audit-journal compliance compliance-duerp compliance-postings compliance-share compliance-sos dish-quality maintenance maintenance-repairs privacy registers retention sensitive-views",
  steering:
<<<<<<< HEAD
    "ai-budget automation-drafts automation-triggers automations context-data dashboard dashboard-layout home-figures home-prefs home-setup home-todo ialtair ialtair-achats ialtair-caisse ialtair-calculs ialtair-commun ialtair-dehors ialtair-finance ialtair-hygiene ialtair-liaisons ialtair-oubli ialtair-personne ialtair-precision ialtair-presence ialtair-projets ialtair-rh ialtair-securite ialtair-suivi ialtair-synthese ialtair-terrain public-data reporting service-briefing tasks weather ialtair-seuils",
||||||| 2db14ca6c
    "ai-budget automation-drafts automation-triggers automations context-data dashboard dashboard-layout home-figures home-prefs home-setup home-todo ialtair ialtair-achats ialtair-caisse ialtair-calculs ialtair-commun ialtair-dehors ialtair-finance ialtair-hygiene ialtair-liaisons ialtair-oubli ialtair-personne ialtair-precision ialtair-presence ialtair-projets ialtair-rh ialtair-suivi ialtair-synthese ialtair-terrain public-data reporting service-briefing tasks weather ialtair-seuils",
=======
    "ai-budget automation-drafts automation-triggers automations context-data dashboard dashboard-layout home-figures home-prefs home-setup home-todo ialtair ialtair-achats ialtair-caisse ialtair-calculs ialtair-commun ialtair-dehors ialtair-fermetures ialtair-finance ialtair-hygiene ialtair-liaisons ialtair-mesures ialtair-oubli ialtair-personne ialtair-precision ialtair-presence ialtair-projets ialtair-rh ialtair-seuils ialtair-suivi ialtair-synthese ialtair-terrain public-data reporting service-briefing tasks weather",
>>>>>>> origin/main
  platform:
    "admin-journal client-measures data-room promotion db-cube db-explorer db-guard db-speed platform platform-accounts platform-admin platform-feedback platform-catalog platform-catalog-common platform-catalog-suppliers platform-costs platform-family-icons platform-incidents platform-price-list platform-settings security-overview supervision",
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
