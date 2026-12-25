import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Pages et routes ouvertes sans compte (audit sécurité N-08, v0.593). Elles tournent sans le cloisonnement de la base
 * (aucun restaurant lié, ADR-180) : seule la vérification du code les protège. Toute nouvelle page publique doit donc
 * être relue puis ajoutée ici avec la raison qui la rend sûre ; sinon elle doit appeler une garde de session.
 */
const PUBLIC_SURFACE: Record<string, string> = {
  ".well-known/apple-app-site-association/route.ts":
    "liens des applis iPhone (AP2-03) : identifiants publics des applis et chemins des modules, sans base",
  ".well-known/assetlinks.json/route.ts":
    "liens des applis Android (AP2-03) : identifiants publics des applis et empreinte publique du certificat, sans base",
  "allergenes/[jeton]/page.tsx": "lien partagé par le restaurant (jeton)",
  "api/achats/bon-de-commande/[token]/route.ts": "fichier ou manifeste à jeton aléatoire",
  "api/campagne/lien/[jeton]/[n]/route.ts": "newsletter : jeton haché par destinataire, compteurs plafonnés (N-12)",
  "api/campagne/ouverture/[jeton]/route.ts": "newsletter : jeton haché par destinataire, compteurs plafonnés (N-12)",
  "api/desabonnement/route.ts": "newsletter : jeton haché par destinataire, compteurs plafonnés (N-12)",
  "api/google-posts/image/[token]/route.ts": "fichier ou manifeste à jeton aléatoire",
  "api/haccp/etiquettes/brother/[token]/etiquette.pdf/route.ts": "fichier ou manifeste à jeton aléatoire",
  "api/mesures/route.ts":
    "mesures de vitesse anonymes des navigateurs : 16 Ko au plus, 120 par minute et par IP, aucune donnée lue en retour (204)",
  "api/notifications/ouvrir/route.ts":
    "alerte touchée ou lien d'e-mail : lit la session (`openCompany`), société changée pour un membre seulement, page interne",
  "api/oubli/route.ts": "déconnexion : demande au navigateur d'oublier ses copies, sans lire ni écrire aucune donnée",
  "api/health/route.ts": "état du service, sans donnée",
  "api/session/route.ts":
    "session du navigateur : rend seulement les identifiants de son propre compte et de sa société, null sans session",
  "api/pwa/[code]/route.ts": "fichier ou manifeste à jeton aléatoire",
  "api/social/image/[token]/route.ts": "fichier ou manifeste à jeton aléatoire",
  "api/social/video/[token]/route.ts":
    "vidéo lue par Meta (v0.637) : jeton aléatoire, servie seulement si prête et liée à une publication programmée ou publiée",
  "api/wallet/apple/[code]/route.ts":
    "carte de fidélité : code aléatoire, jamais la carte d'une fiche existante (N-01)",
  "api/wallet/google/[code]/route.ts":
    "carte de fidélité : code aléatoire, jamais la carte d'une fiche existante (N-01)",
  "api/wallet/apple/ws/v1/devices/[device]/registrations/[passType]/[serial]/route.ts":
    "service web Apple Wallet : inscription refusée sans le jeton propre à la carte (en-tête Authorization)",
  "api/wallet/apple/ws/v1/devices/[device]/registrations/[passType]/route.ts":
    "service web Apple Wallet : identifiant d'appareil aléatoire d'Apple, ne rend que des numéros de série",
  "api/wallet/apple/ws/v1/log/route.ts": "service web Apple Wallet : messages tronqués écrits dans le journal",
  "api/wallet/apple/ws/v1/passes/[passType]/[serial]/route.ts":
    "service web Apple Wallet : carte rendue seulement avec son jeton (en-tête Authorization)",
  "appli/[code]/route.ts": "lien de téléchargement des applis : renvoie vers une boutique, sans donnée ni base",
  "assistance/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "avis/[jeton]/route.ts": "QR d'avis : jeton du restaurant",
  "bienvenue/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "bienvenue/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "cgu/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "confidentialite/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "controle/actions.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/dossier/route.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/haccp/route.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/page.tsx": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/pieces/route.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/pms/route.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "controle/rh/route.ts": "accès contrôleur : lien à jeton, durée limitée, lecture seule",
  "decouvrir/[...inconnue]/page.tsx": "page introuvable du site public, aucune donnée lue",
  "decouvrir/conseils/[slug]/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/conseils/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/demonstration/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/ecosysteme/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/faq/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/groupes/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/ia-ltair/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/metiers/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/modules/[slug]/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/pourquoi/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/securite/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "decouvrir/tarifs/page.tsx":
    "site public : prix et nombre de places de lancement restantes (demande du porteur du 21/12)",
  "decouvrir/solutions/[slug]/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "demande-de-prix/actions.ts": "document envoyé à un tiers : jeton aléatoire",
  "demande-de-prix/page.tsx": "document envoyé à un tiers : jeton aléatoire",
  "desabonnement/actions.ts": "newsletter : jeton haché par destinataire, compteurs plafonnés (N-12)",
  "desabonnement/page.tsx": "newsletter : jeton haché par destinataire, compteurs plafonnés (N-12)",
  "fidelite/[code]/actions.ts": "carte de fidélité : code aléatoire, jamais la carte d'une fiche existante (N-01)",
  "fidelite/[code]/page.tsx": "carte de fidélité : code aléatoire, jamais la carte d'une fiche existante (N-01)",
  "hors-application/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "sur-ordinateur/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "inscription/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "inscription/confirmer/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "inscription/renvoyer/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "installation/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "installation/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "llms.txt/route.ts": "site public, aucune donnée de restaurant hors fiche publiée",
  "login/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "login/verification/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "ma-reservation/[jeton]/actions.ts": "réservation en ligne : jeton du restaurant ou de la réservation",
  "ma-reservation/[jeton]/page.tsx": "réservation en ligne : jeton du restaurant ou de la réservation",
  "mentions-legales/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "mot-de-passe-oublie/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "mot-de-passe-oublie/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "nuisibles/[jeton]/actions.ts": "lien partagé par le restaurant (jeton)",
  "nuisibles/[jeton]/page.tsx": "lien partagé par le restaurant (jeton)",
  "ouvrir/[token]/route.ts":
    "fichier ouvert depuis une appli : jeton HMAC de 5 min, chemin de fichier connu, droits de la personne rejoués",
  "reinitialiser/actions.ts": "connexion, inscription ou lien signé à usage unique",
  "reinitialiser/page.tsx": "connexion, inscription ou lien signé à usage unique",
  "reserver/[jeton]/actions.ts": "réservation en ligne : jeton du restaurant ou de la réservation",
  "reserver/[jeton]/bouton/[emplacement]/route.ts": "réservation en ligne : jeton du restaurant ou de la réservation",
  "reserver/[jeton]/groupe/page.tsx": "réservation en ligne : jeton du restaurant ou de la réservation",
  "reserver/[jeton]/page.tsx": "réservation en ligne : jeton du restaurant ou de la réservation",
  "restaurant/[slug]/page.tsx": "fiche publique choisie par le restaurant",
  "restaurant/sitemap.xml/route.ts": "site public, aucune donnée de restaurant hors fiche publiée",
  "signer/page.tsx": "document envoyé à un tiers : jeton aléatoire",
  "sous-traitance/page.tsx": "site public, aucune donnée de restaurant hors fiche publiée",
  "verifier/[jeton]/page.tsx": "connexion, inscription ou lien signé à usage unique",
};

const GUARD =
  /requirePage|routeSession|requireSession|requirePlatform|requireApiSession|currentSession\(|requireTablet|currentTablet|requireDevice|apiAuth|bearer|verifyCron|requireAdmin|requirePlatformAdmin/;
const APP = path.resolve("src/app");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "(app)") walk(p, out);
    } else if (/^(page\.tsx|route\.ts|actions\.ts)$/.test(name))
      out.push(path.relative(APP, p).split(path.sep).join("/"));
  }
  return out;
}

describe("surface publique (N-08)", () => {
  const files = walk(APP);
  it("chaque page ou route sans garde de session est relue et listée", () => {
    const unguarded = files.filter((f) => !GUARD.test(readFileSync(path.join(APP, f), "utf8")));
    expect(unguarded.filter((f) => !(f in PUBLIC_SURFACE))).toEqual([]);
  });
  it("la liste ne garde pas de page disparue", () => {
    expect(Object.keys(PUBLIC_SURFACE).filter((f) => !files.includes(f))).toEqual([]);
  });
});
