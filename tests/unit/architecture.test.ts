/**
 * Règles d'architecture d'ALTAIR (audit du code C-12 et C-13, v0.463), vérifiées sur le code lui-même :
 *
 * 1. Chaque service qui écrit dans la base vérifie un droit (`assertPermission`, `hasPermission` ou une garde
 *    `assert…` dédiée : administrateur de la plateforme, propriétaire, etc.), sauf les exceptions listées avec leur raison.
 * 2. Chaque service qui écrit filtre par organisation (`organizationId`), sauf les données publiques partagées.
 * 3. Les écrans (src/app, src/components) ne lisent ni n'écrivent la base directement : ils passent par un service.
 *    Les fichiers déjà en écart sont listés ; ils sont corrigés au lot 3 de l'audit du code et la liste ne peut que rétrécir.
 *
 * Un nouveau fichier qui enfreint une règle fait échouer ce test : corrigez-le, ou ajoutez une exception argumentée.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- module JavaScript du script de rangement, sans déclaration de types
import { DOMAINES } from "../../scripts/ranger-services.mjs";

const SERVICES = "src/lib/services";
const WRITES = /\.(insert|update|delete)\(/;
const GUARD = /\bassert[A-Z]\w*\(|\bhasPermission\(/;

const NO_PERMISSION: Record<string, string> = {
  "haccp-corrective-commun.ts":
    "action corrective ouverte dans la transaction d'un relevé déjà contrôlé, ou par le contrôle automatique ; journalisée",
  "haccp-corrective-rappels.ts": "rappels du planificateur : aucune action d'une personne",
  "haccp-jours-ouverts.ts": "aucune écriture en base : les seuls « delete » retirent un jour d'un ensemble en mémoire",
  "signatures-rappels.ts":
    "rappels et demandes expirées, lancés par le planificateur ; chaque changement est journalisé",
  "transport-commun.ts":
    "justificatif rangé et relance rouverte dans la transaction de transport.ts ou transport-salarie.ts, déjà gardés",
  "establishment-deletion-suites.ts":
    "appelé par establishment-deletion et company-deletion, qui vérifient le droit de supprimer (assertCanDeleteStructure)",
  "avis-paiement-reprise.ts":
    "brique appelée dans la transaction d'un geste déjà contrôlé et journalisé (modules, abonnement, réactivation)",
  "administratif-dossier.ts":
    "dossier composé pour un appelant déjà passé par canGive (page et lien du contrôleur) ; chaque pièce relit son propre droit",
  "employee-invitations.ts":
    "invitation acceptée par la personne elle-même : lien personnel secret, à usage unique et daté",
  "notification-envois.ts": "file d'envoi relue par le planificateur : aucune action d'une personne",
  "notification-essai.ts": "essai envoyé seulement aux appareils et à l'adresse de la personne connectée (ctx.userId)",
  "notification-preferences.ts": "chacun règle ses propres notifications : tout est filtré par ctx.userId",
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
  "purchases-commun.ts": "article archivé rouvert dans la transaction d'un appelant qui a vérifié le droit",
  "invoices.ts":
    "factures de l'abonnement, émises par le planificateur ou par subscription.ts et collections.ts, déjà gardés",
  "einvoices.ts": "factures de l'éditeur transmises par le planificateur, sans personne connectée",
  "trials.ts": "empreinte de la période gratuite, écrite à l'attribution de l'offre (offer.ts, planificateur)",
  "offer.ts": "offre attribuée à l'inscription, dans la transaction de la confirmation, sans personne connectée",
  "google-posts-envoi.ts":
    "passe du planificateur ; « publier maintenant » passe par publishGooglePostNow (google-posts), qui vérifie marketing.manage",
  "social-video-suivi.ts": "planificateur : relit chez Facebook les vidéos déjà envoyées, sans personne connectée",
  "social-commun.ts": "aucune écriture en base : le seul « update » calcule l'empreinte d'une légende",
  "pennylane-synchro.ts":
    "étapes internes de la lecture Pennylane, lancées par runPennylaneSync (pennylane) ; à la main, syncPennylane vérifie bank.manage",
  "pennylane-societe.ts":
    "interne : bien du registre rendu à sa facture à la fin de runPennylaneSync (pennylane) ; à la main, syncPennylane vérifie bank.manage",
  "pennylane-reprise.ts":
    "interne : choix d'avant la déconnexion remis par runPennylaneSync (pennylane) ; à la main, syncPennylane vérifie bank.manage",
  "maintenance-repairs-commun.ts":
    "interne : passage de la panne en réparation, dans la transaction d'un devis (maintenance-devis), qui vérifie maintenance.manage ou maintenance.approve",
  "pennylane-write.ts": "droit pennylane.write vérifié par target (pennylane-write-commun)",
  "pennylane-write-commandes.ts": "droit pennylane.write vérifié par target (pennylane-write-commun)",
  "pennylane-write-creation.ts": "droit pennylane.write vérifié par establishmentTarget (pennylane-write-commun)",
  "catalogue-copie.ts":
    "interne : copie chez un restaurant dans la transaction des services de la base Achats, qui vérifient assertCatalogManager ou assertAdmin",
  "catalogue-report.ts":
    "interne : report d'une modification dans la transaction des services de la base Achats, qui vérifient assertCatalogManager",
  "avis-auto-programmation.ts":
    "appelé dans la transaction de syncGoogleReviews, qui vérifie le droit (google-business.ts)",
  "google-avis-enregistrement.ts":
    "appelé dans la transaction de syncGoogleReviews, qui vérifie le droit (google-business.ts)",
  "google-avis-changements.ts":
    "appelé dans la transaction de syncGoogleReviews, qui vérifie le droit (google-business.ts)",
  "template-packs.ts":
    "interne : suite d'un changement de colis, updateProduct et la base Achats ALTAIR ont déjà vérifié le droit",
  "recipe-doses.ts":
    "interne : suite d'un changement d'unité, updateProduct et convertItemToContentUnit ont déjà vérifié stock.manage",
  "connexion-arretee.ts":
    "connexion mise en erreur par le planificateur quand un compte relié ne répond plus à personne ; aucune page ne l'appelle",
  "social-acces.ts":
    "accès Meta relu par le planificateur ou pendant un envoi : seul l'état donné par Meta est noté, aucune action d'une personne",
  "notification-waiting.ts": "envois en attente arrêtés, appelée par le centre de notifications et le planificateur",
  "mail-retours.ts": "avis de non-remise de la boîte d'ALTAIR, lus par le planificateur sans utilisateur",
  "mail-adresse-corrigee.ts":
    "e-mails en file d'une fiche dont l'adresse change, dans la transaction d'updateEmployee et d'updateSupplier (droit vérifié et journal écrit là)",
  "mail-perimes.ts":
    "e-mails en file dont le sujet est passé, appelée par deliverOutbox (mail-envoi.ts) sans utilisateur",
  "night-mails.ts": "file d'envoi au matin, appelée par deliverOutbox (mail-envoi.ts) sans utilisateur",
  "ialtair-oubli.ts": "effacement d'une personne : droit vérifié par l'appelant (fiche client, durées de conservation)",
  "tablet-people.ts":
    "nom effacé dans la transaction d\'un appelant qui a vérifié le droit et écrit le journal (client supprimé, fin de conservation)",
  "account-erasure.ts":
    "appelé dans la transaction d'un service déjà gardé (suppression d'un client par ALTAIR) ou du planificateur (fin de conservation)",
  "connexions-coupees.ts":
    "passe du planificateur, sans personne connectée : un message aux responsables des connexions, un repère sur la connexion",
  "preuves-pointage.ts":
    "rangement technique des preuves de pointage, appelé par clock.ts (droit vérifié) et par le planificateur (C12-010)",
  "file-encryption.ts":
    "rechiffrement de nuit des pièces d'avant (planificateur, sans personne connectée), contenu inchangé",
  "audit.ts": "écrit le journal d'audit pour le service qui l'appelle, déjà gardé",
  "auth.ts": "connexion et sessions : la personne n'est pas encore identifiée",
  "google-moderation.ts":
    "relecture des publications chez Google par le planificateur, sans personne connectée ; la publication relue était déjà gardée",
  "google-fiche-deplacee.ts":
    "appelé seulement par syncGoogleReviews et setEstablishmentLocation, qui vérifient le droit et l'établissement (google-business.ts)",
  "google-review-cleanup.ts":
    "appelé seulement dans la transaction de google-account et google-business, qui vérifient le droit",
  "haccp-access.ts": "compte technique d'une tablette déjà appairée par un responsable (tablettes.ts vérifie le droit)",
  "visits.ts": "sous-requêtes de comptage (tampons, visites) ; droit et établissement vérifiés par l'appelant",
  "waitlist-offer.ts":
    "appelée seulement dans la transaction d'une annulation déjà gardée (reservations.ts, ou lien client à jeton de reservation-self-service.ts)",
  "login-devices.ts": "appareils de connexion de l'utilisateur connecté lui-même",
  "ape-refresh.ts":
    "tâche planifiée du serveur (nouveau code APE relu dans l'annuaire public), aucune personne derrière",
  "delivery-alerts.ts": "tâche planifiée du serveur (livraisons du jour et en retard), aucune personne derrière",
  "mineur-tard.ts": "tâche planifiée du serveur (alerte du soir, moins de 18 ans), aucune personne derrière",
  "rappel-service.ts":
    "tâche planifiée du serveur (rappel avant service demandé par le salarié), aucune personne derrière",
  "pause-oubliee.ts": "tâche planifiée du serveur (rappel de fin de pause), aucune personne derrière",
  "missed-out.ts": "tâche planifiée du serveur (rappel de départ oublié), aucune personne derrière",
  "missed-clock.ts": "tâche planifiée du serveur (rappel de pointage), aucune personne derrière",
  "pennylane-changes.ts":
    "tâche planifiée du serveur (changements Pennylane toutes les 5 minutes), aucune personne derrière",
  "planning-notices.ts": "tâche planifiée et suite d'une publication déjà gardée dans planning.ts",
  "public-sources.ts": "état de lecture des sources publiques communes à tous, aucune donnée d'un restaurant",
  "product-photo-store.ts": "photothèque publique partagée (photos libres), aucune donnée d'un restaurant",
  "product-photos.ts": "cache en mémoire des photos publiques",
  "reservation-self-service.ts": "page publique du client, protégée par un jeton secret à usage limité",
  "setup.ts": "installation initiale, protégée par ALTAIR_SETUP_TOKEN et refusée dès qu'un compte existe",
  "stock-expiry-auto.ts": "tâche planifiée du serveur (dates limites), aucune personne derrière",
  "stock-expiry-transfer.ts":
    "dates limites d'un transfert de stock : appelé par stock-transfers.ts, qui vérifie le droit et les deux restaurants",
  "edit-conflict.ts":
    "lit seulement le nom et l'heure du dernier changement d'une fiche, appelé par des actions déjà gardées",
  "haccp-suivis-retard.ts":
    "planificateur : pose la marque d'une alerte de refroidissement en retard pour tous les restaurants, sans rien écrire au registre ; l'alerte se règle depuis les services de mesure, gardés",
  "sync-journal.ts": "journal technique des synchronisations, appelé par des services déjà gardés",
  "close-invites.ts":
    "annule les liens d'invitation d'un compte, appelé dans la transaction d'un retrait d'accès ou d'un mot de passe fixé (services gardés), ou du départ d'un salarié",
  "client-measures.ts":
    "mesures de vitesse anonymes envoyées par les navigateurs (/api/mesures, limitées par IP) et purge planifiée ; le rapport est lu par une page réservée à l'administrateur de la plateforme",
};

const NO_ORGANIZATION: Record<string, string> = {
  "file-encryption.ts":
    "planificateur : rechiffre les pièces de toutes les organisations, sans en lire ni changer le sens",
  "context-data.ts": "données publiques (INSEE, Météo-France) communes à tous",
  "public-data.ts":
    "données publiques (Ciqual, Alim'confiance, calendrier scolaire, événements) communes à tous ; lectures filtrées par requireEstablishment",
  "db-guard.ts":
    "contrôle de nuit de la plateforme (catalogue PostgreSQL, tailles des tables), aucune donnée d'un restaurant",
  "product-photo-store.ts": "photothèque publique partagée",
  "product-photos.ts": "cache en mémoire des photos publiques",
  "client-measures.ts":
    "mesures de vitesse de la plateforme, sans organisation ni donnée d'un restaurant (route et métrique seulement)",
  "platform-incidents.ts":
    "pannes du site ALTAIR lui-même, communes à tous ; prévient les administrateurs de la plateforme (altairAdmins)",
};

/** Écrans qui interrogent encore la base directement (à déplacer dans un service au lot 3). Ne rien ajouter ici. */
// Vidée au lot 3 de l'audit du code (v0.483) : plus aucun écran ne lit ni n'écrit la base directement.
const DB_IN_UI_DEBT = new Set<string>([]);
const DB_CALL = /\bdb\.(select|insert|update|delete|execute|query|transaction)\b/;

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p.split(path.sep).join("/")] : [];
  });

/**
 * Graphe des imports de src (audit d'architecture ARC-08 et ARC-09, v0.620) : imports et réexports statiques de valeurs
 * (`import type` exclu : effacé à la compilation), chemins « @/ » et relatifs résolus vers les fichiers .ts/.tsx.
 */
const IMPORT_RE = /^\s*(?:import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+["']([^"']+)["']/gm;
const TYPE_ONLY = /^\{\s*(?:type\s+\w+(?:\s+as\s+\w+)?\s*,?\s*)+\}$/;
function importGraph(): Map<string, Set<string>> {
  const all = walk("src");
  const known = new Set(all);
  const resolve = (from: string, spec: string) => {
    const base = spec.startsWith("@/")
      ? path.posix.join("src", spec.slice(2))
      : spec.startsWith(".")
        ? path.posix.join(path.posix.dirname(from), spec)
        : null;
    if (!base) return null;
    for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
      if (known.has(c)) return c;
    return null;
  };
  const graph = new Map<string, Set<string>>();
  for (const f of all) {
    const out = new Set<string>();
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(IMPORT_RE)) {
      if (TYPE_ONLY.test(m[1]!.trim())) continue;
      const r = resolve(f, m[2]!);
      if (r) out.add(r);
    }
    graph.set(f, out);
  }
  return graph;
}

/** Cycles d'imports (composantes fortement connexes de plus d'un fichier, algorithme de Tarjan). */
function importCycles(graph: Map<string, Set<string>>): string[][] {
  let n = 0;
  const index = new Map<string, number>(),
    low = new Map<string, number>(),
    stack: string[] = [],
    onStack = new Set<string>(),
    cycles: string[][] = [];
  const visit = (v: string) => {
    index.set(v, n);
    low.set(v, n++);
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const c: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        c.push(w);
      } while (w !== v);
      if (c.length > 1) cycles.push(c.sort());
    }
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return cycles;
}

describe("architecture", () => {
  // Services rangés par domaine (lot 4, v0.524) : les exceptions restent nommées par le nom du fichier, unique.
  const files = new Map(walk(SERVICES).map((p) => [path.basename(p), p]));
  const services = [...files.keys()];
  const src = (f: string) => readFileSync(files.get(f) ?? path.join(SERVICES, f), "utf8");
  const writing = services.filter((f) => WRITES.test(src(f)));

  it("chaque service qui écrit vérifie un droit, ou a une raison écrite", () => {
    expect(writing.filter((f) => !GUARD.test(src(f)) && !NO_PERMISSION[f])).toEqual([]);
  });

  it("chaque service qui écrit filtre par organisation, ou a une raison écrite", () => {
    expect(writing.filter((f) => !src(f).includes("organizationId") && !NO_ORGANIZATION[f])).toEqual([]);
  });

  it("les listes d'exceptions ne gardent pas de service disparu ou désormais en règle", () => {
    for (const f of Object.keys(NO_PERMISSION)) {
      expect(services, f).toContain(f);
      expect(GUARD.test(src(f)), `${f} vérifie désormais un droit : retirez-le de NO_PERMISSION`).toBe(false);
    }
    for (const f of Object.keys(NO_ORGANIZATION)) {
      expect(services, f).toContain(f);
      expect(
        src(f).includes("organizationId"),
        `${f} filtre désormais par organisation : retirez-le de NO_ORGANIZATION`,
      ).toBe(false);
    }
  });

  it("les écrans passent par les services pour lire ou écrire la base", () => {
    const ui = [...walk("src/app"), ...walk("src/components")];
    const direct = ui.filter((f) => DB_CALL.test(readFileSync(f, "utf8")));
    expect(direct.filter((f) => !DB_IN_UI_DEBT.has(f))).toEqual([]);
    // La dette ne peut que rétrécir : un fichier corrigé doit sortir de la liste.
    expect([...DB_IN_UI_DEBT].filter((f) => !direct.includes(f))).toEqual([]);
  });

  it("les services sont rangés par domaine, sans fichier à plat ni nom en double", () => {
    expect(
      readdirSync(SERVICES).filter((f) => f.endsWith(".ts")),
      "fichier directement dans src/lib/services",
    ).toEqual([]);
    const all = walk(SERVICES);
    expect(all.length, "nom de service en double dans deux domaines").toBe(files.size);
    const where = Object.fromEntries(
      Object.entries(DOMAINES as Record<string, string>).flatMap(([d, n]) => n.split(/\s+/).map((b) => [b, d])),
    );
    // Le tableau des domaines de scripts/ranger-services.mjs suit les fichiers (il sert à réécrire les branches anciennes).
    expect(
      all.filter((p) => where[path.basename(p, ".ts")] !== p.split("/").at(-2)),
      "ajoutez le service à DOMAINES",
    ).toEqual([]);
    expect(
      Object.keys(where).filter((b) => !files.has(`${b}.ts`)),
      "service retiré : enlevez-le de DOMAINES",
    ).toEqual([]);
  });

  it("aucun cycle d'imports entre fichiers (ARC-08)", () => {
    // Un cycle rend l'ordre de chargement fragile et empêche de séparer les domaines. Pour le casser : sortir la partie
    // commune dans un fichier que les deux importent (ex. reservations/waitlist-offer.ts, haccp/haccp-period-summary.ts).
    expect(importCycles(importGraph())).toEqual([]);
  });

  it("un module n'importe pas l'écran « ui » d'un autre module (ARC-09)", () => {
    // Les composants communs vont dans src/components/ui ; src/app/(app)/<module>/ui.tsx reste propre à son module.
    const APP = "src/app/(app)/";
    const moduleOf = (f: string) => (f.startsWith(APP) ? f.slice(APP.length).split("/")[0]! : null);
    const bad: string[] = [];
    for (const [f, deps] of importGraph())
      for (const d of deps) {
        const target = moduleOf(d);
        if (target && /\/ui\.tsx?$/.test(d) && moduleOf(f) !== target) bad.push(`${f} → ${d}`);
      }
    expect(bad).toEqual([]);
  });

  it("un seul endroit crée un compte utilisateur : insertUser de core/auth.ts (ARC-26)", () => {
    const writers = walk("src").filter(
      (f) => /\.insert\(\s*schema\.users\s*\)/.test(readFileSync(f, "utf8")) && !f.endsWith("services/core/auth.ts"),
    );
    expect(writers).toEqual([]);
  });

  it("les services n'avalent pas un échec sans trace (ARC-11)", () => {
    // `.catch(logged("scope", repli))` (src/lib/fallback.ts) garde le repli et écrit l'échec au journal.
    // Seule exception : un corps JSON facultatif (`res.json().catch(() => null)`).
    const silent = walk(SERVICES).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .map((l, i) => [f, i + 1, l] as const)
        .filter(([, , l]) => /\.catch\(\(\) => (null|\[\]|false|undefined)\)/.test(l) && !/\.json\(\)\.catch/.test(l))
        .map(([file, n]) => `${file}:${n}`),
    );
    expect(silent).toEqual([]);
  });

  it("les erreurs des services héritent de DomainError ; les refus ne se trient plus par texte (ARC-10)", () => {
    // GoogleAccountError garde son propre champ `code` (révocation, droits) : c'est une erreur de connexion externe.
    const plain = walk(SERVICES).flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/class (\w+Error) extends Error\b/g)]
        .map((m) => m[1])
        .filter((name) => name !== "GoogleAccountError")
        .map((name) => `${f}: ${name}`),
    );
    expect(plain).toEqual([]);
    expect(readFileSync("src/lib/actions/quiet.ts", "utf8")).not.toMatch(/\/introuvable\//);
  });

  it("chaque exception ESLint écrit sa raison après « -- »", () => {
    const code = [...walk("src"), ...walk("tests"), ...walk("scripts")];
    const bare = code
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .map((l, i) => [f, i + 1, l] as const),
      )
      .filter(
        ([, , l]) =>
          /(^\s*|[;,)}\]]\s*)\/\/\s*eslint-disable|^\s*\/\*\s*eslint-disable|\{\s*\/\*\s*eslint-disable/.test(l) &&
          !/eslint-disable[^\n]*\s--\s\S/.test(l),
      )
      .map(([f, n]) => `${f}:${n}`);
    expect(bare).toEqual([]);
  });
});
