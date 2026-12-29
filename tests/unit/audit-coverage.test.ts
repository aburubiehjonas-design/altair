/**
 * « Qui a fait quoi » partout (v0.462, lot 2 Base de données, ADR-289) : chaque service qui écrit dans la base inscrit ses
 * écritures au journal d'audit (`writeAudit`). Les seules exceptions sont listées ici avec leur raison : données publiques
 * mises en cache, traces techniques, ou écritures déjà journalisées par le service qui les appelle.
 * Un nouveau service qui écrit sans journal fait échouer ce test.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = "src/lib/services";
const EXEMPT: Record<string, string> = {
  "haccp-trace-commun.ts":
    "interne : photos ajoutées dans la transaction de recordTrace et addTracePhotos, qui vérifient le droit et tiennent le journal",
  "reputation-commun.ts":
    "interne : avis marqués signalés dans la transaction de applyReviewRules (reputation-regles.ts)",
  "reputation-regles.ts":
    "interne : règles appliquées dans la transaction de addReview, importReviews et syncGoogleReviews, qui vérifient le droit et tiennent le journal",
  "price-requests-commun.ts":
    "interne : liens créés dans la transaction de sendPriceRequest et supplierLink, qui vérifient le droit et tiennent le journal",
  "registers-commun.ts": "aucune écriture en base : le seul « delete » retire un identifiant d'un ensemble",
  "stock-prix.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'une liste d'articles",
  "planning-signatures-commun.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'une semaine",
  "compliance-duerp-modele.ts": "journal tenu par audit() (compliance-duerp-commun.ts)",
  "compliance-duerp-saisie.ts": "journal tenu par audit() (compliance-duerp-commun.ts)",
  "compliance-duerp-versions.ts": "journal tenu par audit() (compliance-duerp-commun.ts)",
  "business-docs-commun.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'un fichier",
  "planning-shifts-commun.ts": "interne : semaine marquée modifiée dans la transaction d'un geste déjà journalisé",
  "members-commun.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'un accès",
  "haccp-corrective-rappels.ts": "rappel envoyé aux responsables, l'action corrective elle-même ne change pas",
  "haccp-jours-ouverts.ts": "aucune écriture en base : les seuls « delete » retirent un jour d'un ensemble en mémoire",
  "supplier-offers-prix.ts":
    "historique de prix écrit dans la transaction de l'enregistrement de l'offre, déjà journalisé",
  "transport-commun.ts": "justificatif et relance écrits dans la transaction d'un geste déjà journalisé",
  "avis-paiement-reprise.ts":
    "brique appelée dans la transaction d'un geste déjà contrôlé et journalisé (modules, abonnement, réactivation)",
  "notification-center.ts":
    "trace technique : notifications créées et classées par un service qui écrit déjà son geste au journal",
  "notification-envois.ts":
    "trace technique des envois : chaque essai et son résultat sont gardés avec la notification",
  "accounts.ts":
    "état d'accès recalculé après un geste déjà journalisé (facture, abonnement, restaurant), aucune action d'une personne",
  "trials.ts": "empreinte anonyme de la période gratuite, sans personne ni valeur d'avant",
  "social-commun.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'une légende",
  "close-invites.ts":
    "annule les liens d'invitation dans la transaction d'un service qui écrit déjà le retrait d'accès ou le mot de passe fixé",
  "connexions-coupees.ts":
    "repère technique « panne signalée » posé avec la notification, aucune donnée du restaurant modifiée",
  "ialtair-oubli.ts":
    "effacement d'une personne inscrit au journal par l'appelant (fiche client, durées de conservation)",
  "tablet-people.ts":
    "nom effacé dans la transaction d\'un appelant qui a vérifié le droit et écrit le journal (client supprimé, fin de conservation)",
  "account-erasure.ts":
    "appelé par retention.ts et platform-admin.ts, qui inscrivent eux-mêmes l'effacement au journal",
  "context-data.ts": "données publiques (INSEE, Météo-France) mises en cache, aucune personne",
  "administratif-contenu.ts":
    "texte tiré d'un fichier déjà déposé (dépôt journalisé), relu par le planificateur pour la recherche : aucune action d'une personne",
  "weather.ts": "météo publique mise en cache, aucune personne",
  "template-packs.ts": "interne : le nombre de lignes changées est écrit au journal par l'appelant (product.update)",
  "recipe-doses.ts":
    "interne : le nombre de lignes changées est écrit au journal par l'appelant (product.update, purchase_item.content_unit)",
  "public-data.ts":
    "données publiques en cache (Ciqual, Alim'confiance, calendrier scolaire, événements) et rapprochement automatique ; le choix d'un aliment par une personne passe par recipe-nutrition (journalisé)",
  "establishment-deletion-suites.ts":
    "e-mails en file arrêtés dans la transaction de suppression, journalisée par establishment-deletion et company-deletion",
  "haccp-archive.ts":
    "archive PDF écrite dans la transaction de suppression d'un établissement ou d'une société, journalisée par establishment-deletion et company-deletion",
  "product-recalls.ts":
    "fiches RappelConso publiques en cache ; les actions correctives ouvertes passent par haccp-corrective (journalisé)",
  "product-photo-store.ts": "photothèque publique partagée (photos libres), aucune donnée d'un restaurant",
  "product-photos.ts": "cache en mémoire seulement",
  "platform-incidents.ts":
    "incidents du site relevés par le planificateur : aucune action d'une personne, et la table est elle-même une trace",
  "client-measures.ts":
    "mesures de vitesse anonymes (route, métrique, valeur) et leur purge à 30 jours : aucune action d'une personne à tracer",
  "sync-journal.ts": "journal technique des synchronisations (integration_sync_runs), il est lui-même une trace",
  "sensitive-views.ts": "journal des consultations sensibles, il est lui-même une trace",
  "preuves-pointage.ts":
    "déplacement technique des preuves de pointage entre la base et le dossier (C12-010) : même contenu, seul le stockage change ; le planificateur trace le lot",
  "file-encryption.ts":
    "chiffrement en place des anciennes pièces (A-06) : même contenu, seul le stockage change ; le planificateur trace le lot",
  "delivery-alerts.ts": "marque « notification envoyée » sur la commande, pour ne pas renvoyer deux fois",
  "notification-waiting.ts": "état d'un envoi déjà décidé, écrit dans l'historique des envois lui-même",
  "mail-retours.ts": "résultat d'un envoi déjà décidé, écrit dans la file d'envoi elle-même",
  "mail-adresse-corrigee.ts":
    "e-mails en file d'une fiche dont l'adresse change, dans la transaction d'updateEmployee et d'updateSupplier (droit vérifié et journal écrit là)",
  "mail-perimes.ts": "résultat d'un envoi déjà décidé, écrit dans la file d'envoi elle-même",
  "night-mails.ts":
    "e-mails d'alerte gardés la nuit, regroupés ou retirés par la file d'envoi avant 7 h : aucune action d'une personne, et l'historique des envois en garde la trace",
  "haccp-suivis-retard.ts":
    "marque « alerte envoyée » pour un refroidissement en retard, pour ne pas prévenir deux fois ; le registre n'est pas modifié",
  "missed-clock.ts": "marque « rappel envoyé » sur le shift, pour ne pas renvoyer deux fois",
  "establishment-comparison.ts": "marque « résumé de la semaine envoyé », pour ne pas renvoyer deux fois",
  "audit-chain.ts": "résultat du contrôle de la nuit (audit_chain_checks), lui-même une trace du journal",
  "db-guard.ts":
    "mesures techniques de la plateforme (contrôle de nuit, tailles des tables), comme les contrôles de chaîne",
  "google-review-cleanup.ts":
    "appelé seulement dans la transaction de google-account et google-business, qui journalisent le changement",
  "pennylane-synchro.ts": "étapes internes de runPennylaneSync (pennylane), qui journalise chaque lecture",
  "pennylane-changes.ts":
    "garde seulement la date de dernière lecture du journal des changements Pennylane (curseur technique) ; la relecture passe par la synchronisation, tracée",
};
const WRITES = /\.(insert|update|delete)\(/;

describe("journal d'audit partout", () => {
  // Services rangés par domaine (lot 4, v0.524) : les exceptions sont nommées par le nom du fichier, unique.
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) =>
      statSync(path.join(dir, f)).isDirectory()
        ? walk(path.join(dir, f))
        : f.endsWith(".ts")
          ? [path.join(dir, f)]
          : [],
    );
  const paths = new Map(walk(DIR).map((p) => [path.basename(p), p]));
  const files = [...paths.keys()];
  it("chaque service qui écrit appelle writeAudit, ou a une raison écrite", () => {
    const missing = files.filter((f) => {
      const src = readFileSync(paths.get(f) ?? path.join(DIR, f), "utf8");
      return WRITES.test(src) && !src.includes("writeAudit") && !EXEMPT[f];
    });
    expect(missing).toEqual([]);
  });
  it("la liste des exceptions ne garde pas de service disparu ou désormais journalisé", () => {
    for (const f of Object.keys(EXEMPT)) {
      expect(files, f).toContain(f);
      expect(readFileSync(paths.get(f) ?? path.join(DIR, f), "utf8").includes("writeAudit"), f).toBe(false);
    }
  });
});
