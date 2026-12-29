/**
 * Lancement de l'application sur plusieurs processus (test de charge 18 restaurants, 2026-12-13) : un seul processus
 * Node n'utilise qu'un cœur, saturé en rush. ALTAIR_APP_WORKERS copies du serveur Next partagent le port 3000.
 * - Planificateur : chaque copie le démarre, le verrou PostgreSQL (TEC-010) n'en laisse passer qu'une à la fois ;
 *   l'état de la dernière passe est relayé à toutes les copies (console de supervision juste, quelle que soit la copie).
 * - Caches en mémoire : une copie qui écrit prévient les autres d'oublier la valeur (src/lib/cache/oubli-partage.ts).
 * - Une copie qui s'arrête est relancée (délai croissant) ; SIGTERM arrête proprement toutes les copies.
 * ALTAIR_APP_WORKERS=1 : comportement d'avant (server.js seul, sans processus parent).
 */
const { AsyncLocalStorage, AsyncResource } = require("node:async_hooks");
const cluster = require("node:cluster");
const { readdirSync } = require("node:fs");
const path = require("node:path");

const n = Math.max(1, Math.min(8, Number.parseInt(process.env.ALTAIR_APP_WORKERS ?? "2", 10) || 1));
const heapMb = Number.parseInt(process.env.ALTAIR_APP_WORKER_HEAP_MB ?? "", 10);

/**
 * En-têtes internes de Next.js retirés de chaque réponse (CY-13 / K-701, audit sécurité du 21/12/2026) :
 * « x-middleware-rewrite » dévoile le chemin interne réécrit par le proxy (src/proxy.ts) ; le navigateur n'en a pas besoin
 * (le routeur de l'application lit « x-nextjs-rewritten-path »). Retiré ici, avant tout relais (Nginx, Caddy, appli native).
 */
const INTERNAL_HEADERS = new Set(["x-middleware-rewrite"]);
function stripInternalHeaders(http) {
  const proto = http.ServerResponse.prototype;
  const setHeader = proto.setHeader;
  proto.setHeader = function (name, value) {
    if (typeof name === "string" && INTERNAL_HEADERS.has(name.toLowerCase())) return this;
    return setHeader.call(this, name, value);
  };
  const writeHead = proto.writeHead;
  proto.writeHead = function (statusCode, ...rest) {
    for (const h of INTERNAL_HEADERS) if (this.hasHeader(h)) this.removeHeader(h);
    const last = rest[rest.length - 1];
    if (last && typeof last === "object" && !Array.isArray(last)) {
      for (const k of Object.keys(last)) if (INTERNAL_HEADERS.has(k.toLowerCase())) delete last[k];
    } else if (Array.isArray(last)) {
      const kept = [];
      // Forme plate [nom, valeur, nom, valeur…] ou liste de paires.
      if (last.length && !Array.isArray(last[0])) {
        for (let i = 0; i < last.length; i += 2)
          if (!INTERNAL_HEADERS.has(String(last[i]).toLowerCase())) kept.push(last[i], last[i + 1]);
      } else for (const pair of last) if (!INTERNAL_HEADERS.has(String(pair[0]).toLowerCase())) kept.push(pair);
      rest[rest.length - 1] = kept;
    }
    return writeHead.call(this, statusCode, ...rest);
  };
}
/**
 * Chacun ses pages (C13-240) : une même connexion ouvre au plus quelques pages à la fois par copie du serveur, les suivantes
 * attendent leur tour ici, avant tout calcul. Sans cette file, une seule personne qui ouvre beaucoup de pages lourdes en
 * même temps occupe la mémoire et les accès à la base de tous les restaurants.
 * - Lectures et envois comptés à part : l'envoi d'un formulaire peut relire une page du site avant de répondre, il ne doit
 *   jamais attendre une place qu'il occupe lui-même. Un envoi qui n'est pas un geste d'ALTAIR (C13-241) ne fait
 *   qu'afficher la page : il compte comme une lecture.
 * - Les pages préparées à l'avance par le navigateur passent après celle que la personne vient de demander.
 * - Une demande en attente dont la page a été fermée est oubliée sans être calculée.
 * - Une page fermée en plein calcul garde sa place tant que ses lectures de la base continuent (src/lib/db/travail-demande.ts) :
 *   le serveur finit ce qu'il a commencé, et recharger sans cesse ne doit pas empiler les calculs.
 * - Visiteur sans connexion et fichiers fixes : non comptés.
 *
 * Les saisies d'abord (C12-333) : chaque copie calcule au plus `ensemble.places` pages à la fois, toutes personnes confondues.
 * Quand le serveur est saturé, les pages suivantes attendent ici et les envois de formulaires passent devant : enregistrer
 * une température ne doit pas attendre derrière cent plannings. Une page fermée pendant l'attente n'est jamais calculée.
 * - Si plus rien n'avance pendant `ensemble.immobile` ms (pages qui s'attendent entre elles, service extérieur muet), une
 *   page de plus est servie à chaque fois : la file ne peut pas se bloquer.
 * - Au-delà de `ensemble.attente` pages en file, le refus est clair et immédiat (503) au lieu d'une attente sans fin.
 */
const REGLES = {
  places: { lecture: 2, envoi: 2 },
  /** Un navigateur en HTTP/2 envoie jusqu'à 128 demandes à la fois (photos d'une grande équipe) : aucune n'est refusée. */
  attente: 150,
  /** Page abandonnée : place rendue après `calme` ms sans lecture de la base, et de toute façon après `auPlus` ms. */
  abandon: { calme: 250, auPlus: 60_000 },
  ensemble: { places: 8, attente: 200, immobile: 1000 },
};
/** Refus poli : une page ouverte par la personne se recharge seule au bout de 10 s, le reste reçoit le texte. */
function refuser(req, res, statut, texte) {
  const page = (req.headers.accept ?? "").includes("text/html");
  const type = page ? "text/html" : "text/plain";
  res.writeHead(statut, { "content-type": `${type}; charset=utf-8`, "retry-after": "5", connection: "close" });
  res.end(
    page
      ? `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
          `<meta http-equiv="refresh" content="10"><title>ALTAIR</title>` +
          `<body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;color:#14213d">` +
          `<p>${texte}</p><p>Cette page se recharge toute seule dans 10 secondes.</p>`
      : texte,
  );
}
/** File commune à toutes les personnes d'une copie du serveur : `entrer` rend de quoi sortir de la file ou rendre la place. */
function fileCommune({ places, attente, immobile }) {
  const enAttente = [];
  let occupees = 0;
  let dernier = 0;
  let veille = null;
  const servirSuivante = () => {
    const pressee = enAttente.findIndex((d) => !d.preparee);
    const [suivante] = enAttente.splice(Math.max(0, pressee), 1);
    if (suivante) occuper(suivante);
  };
  const occuper = (demande) => {
    demande.servie = true;
    occupees++;
    dernier = Date.now();
    demande.calculer();
  };
  const surveiller = () => {
    veille ??= setInterval(() => {
      if (!enAttente.length) {
        clearInterval(veille);
        veille = null;
      } else if (Date.now() - dernier >= immobile) servirSuivante();
    }, immobile / 4);
    veille.unref();
  };
  return {
    pleine: () => occupees >= places && enAttente.length >= attente,
    entrer(calculer, preparee) {
      const demande = { calculer, preparee, servie: false };
      if (occupees < places) occuper(demande);
      else {
        enAttente.push(demande);
        surveiller();
      }
      return {
        servie: () => demande.servie,
        sortir() {
          if (!demande.servie) {
            const i = enAttente.indexOf(demande);
            if (i >= 0) enAttente.splice(i, 1);
            return;
          }
          occupees--;
          dernier = Date.now();
          if (occupees < places) servirSuivante();
        },
      };
    },
  };
}
const COOKIE_CONNEXION = /(?:^|;\s*)(?:__Host-)?altair_(?:session|tablet)=([^;]+)/;
/** Action serveur de Next : en-tête « next-action », ou formulaire en plusieurs parties quand la page n'a pas fini de charger. */
const estUnGeste = (req) =>
  req.method === "POST" &&
  ("next-action" in req.headers || /^multipart\/form-data/i.test(req.headers["content-type"] ?? ""));
function chacunSesPages(http, { places, attente, abandon, ensemble = REGLES.ensemble } = REGLES) {
  /** Par connexion et par sorte : demandes en cours, demandes en attente. */
  const files = new Map();
  const commune = fileCommune(ensemble);
  const suivi = (globalThis.altairDemande ??= new AsyncLocalStorage());
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res, ...rest) {
    const passer = () => emit.call(this, event, req, res, ...rest);
    if (event !== "request" || req.url.startsWith("/_next/static/")) return passer();
    const connexion = COOKIE_CONNEXION.exec(req.headers.cookie ?? "")?.[1];
    if (!connexion) return passer();
    const sorte = estUnGeste(req) ? "envoi" : "lecture";
    const cle = `${sorte} ${connexion}`;
    let file = files.get(cle);
    if (!file) files.set(cle, (file = { enCours: 0, enAttente: [] }));

    const liberer = () => {
      file.enCours--;
      const pressee = file.enAttente.findIndex((d) => !d.preparee);
      const [suivante] = file.enAttente.splice(Math.max(0, pressee), 1);
      if (suivante) suivante.servir();
      else if (!file.enCours) files.delete(cle);
    };
    const abandonner = (travail, fin) => {
      const limite = Date.now() + abandon.auPlus;
      travail.dernier = Math.max(travail.dernier, Date.now());
      const verifier = setInterval(() => {
        const calculee = travail.enCours > 0 || Date.now() - travail.dernier < abandon.calme;
        if (calculee && Date.now() < limite) return;
        clearInterval(verifier);
        fin();
      }, abandon.calme / 5);
      verifier.unref();
    };
    const preparee = "next-router-prefetch" in req.headers;
    // Une demande servie plus tard l'est dans son propre contexte, jamais dans celui de la demande qui lui cède la place.
    const servir = AsyncResource.bind(() => {
      file.enCours++;
      const travail = { enCours: 0, dernier: 0 };
      const calculer = AsyncResource.bind(() => suivi.run(travail, passer));
      const tour = { place: null };
      const fin = () => {
        tour.place?.sortir();
        liberer();
      };
      res.once("close", () => {
        const enCalcul = !tour.place || tour.place.servie();
        if (enCalcul && !res.writableFinished) abandonner(travail, fin);
        else fin();
      });
      if (sorte === "envoi") calculer();
      else tour.place = commune.entrer(calculer, preparee);
    });

    if (sorte === "lecture" && commune.pleine()) {
      if (!file.enCours) files.delete(cle);
      refuser(req, res, 503, "ALTAIR reçoit trop de demandes en ce moment. Réessayez dans quelques secondes.");
    } else if (file.enCours < places[sorte]) servir();
    else if (file.enAttente.length >= attente)
      refuser(req, res, 429, "Trop de pages ouvertes en même temps. Réessayez dans quelques secondes.");
    else {
      const demande = { servir, preparee };
      file.enAttente.push(demande);
      res.once("close", () => {
        const i = file.enAttente.indexOf(demande);
        if (i >= 0) file.enAttente.splice(i, 1);
      });
    }
    return true;
  };
}
/**
 * Arrêt sans attente inutile (vitesse, tour 89) : à chaque mise en ligne, les pages demandées attendent que l'ancienne version
 * soit arrêtée et la nouvelle démarrée (relais « edge »). Le serveur finit les pages en cours, puis attendait encore que le
 * relais lâche ses connexions gardées ouvertes : 10 s de plus, jusqu'à l'arrêt forcé par Docker. Pendant la fermeture, une
 * connexion est coupée dès que sa réponse est partie ; une page en cours n'est jamais coupée.
 */
function arretSansAttente(http) {
  const close = http.Server.prototype.close;
  http.Server.prototype.close = function (...args) {
    const veille = setInterval(() => this.closeIdleConnections(), 50);
    this.once("close", () => clearInterval(veille));
    return close.apply(this, args);
  };
}
/**
 * Code et styles compressés d'avance (C10-152, scripts/compresser-statique.mjs) : un navigateur qui lit le Brotli reçoit le
 * jumeau « .br » préparé à la construction, au lieu d'un gzip refait à chaque demande. Next sert le jumeau comme n'importe quel
 * fichier de .next/static (même durée de conservation) ; seuls le type et la compression sont annoncés ici. Liste lue une fois
 * au démarrage : sans jumeau (construction ancienne, développement), rien ne change.
 */
const TYPES_COMPRESSES = { ".js": "application/javascript; charset=UTF-8", ".css": "text/css; charset=UTF-8" };
/** Un navigateur peut refuser une compression : « br;q=0 ». */
const accepteBrotli = (entete) =>
  String(entete ?? "")
    .split(",")
    .some((x) => /^\s*br\s*(?:;\s*q\s*=\s*(?!0(?:\.0*)?\s*$)[\d.]+\s*)?$/i.test(x));
function fichiersCompresses(http, dossier) {
  let jumeaux;
  try {
    jumeaux = new Set(
      readdirSync(dossier, { recursive: true })
        .filter((f) => f.endsWith(".br"))
        .map((f) => `/_next/static/${f.slice(0, -3).split(path.sep).join("/")}`),
    );
  } catch {
    return;
  }
  if (!jumeaux.size) return;
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res, ...rest) {
    if (event === "request" && req.url.startsWith("/_next/static/") && !req.headers.range) {
      const [adresse, ...demande] = req.url.split("?");
      if (jumeaux.has(adresse)) {
        // Un relais ne doit jamais rendre ce fichier à un navigateur qui ne sait pas le lire.
        res.setHeader("Vary", "Accept-Encoding");
        if (accepteBrotli(req.headers["accept-encoding"])) {
          req.url = [`${adresse}.br`, ...demande].join("?");
          res.setHeader("Content-Type", TYPES_COMPRESSES[path.extname(adresse)]);
          res.setHeader("Content-Encoding", "br");
        }
      }
    }
    return emit.call(this, event, req, res, ...rest);
  };
}
/**
 * Pages envoyées en peu de morceaux (C10-170) : Next vide la compression après chaque petit bout de page, des centaines de fois
 * pour une page chargée, et le gzip n'y trouve presque plus de répétitions : jusqu'à six fois plus d'octets à recevoir sur un
 * téléphone. Le premier bout part tout de suite (le navigateur commence à charger les styles), les suivants au plus toutes les
 * `pause` ms ; la fin de la page part toujours aussitôt. Le contenu reçu est le même.
 */
const PAUSE_ENVOI_MS = 50;
function envoisGroupes(http, pause = PAUSE_ENVOI_MS) {
  // `res.flush` est posé par la compression de Next sur chaque réponse : il est intercepté à ce moment-là.
  Object.defineProperty(http.ServerResponse.prototype, "flush", {
    configurable: true,
    get: () => undefined,
    set(vider) {
      let dernier = -Infinity,
        prevu = null;
      const envoyer = () => {
        prevu = null;
        if (this.writableEnded || this.destroyed) return;
        dernier = performance.now();
        vider.call(this);
      };
      const flush = () => {
        if (prevu) return;
        const attente = dernier + pause - performance.now();
        if (attente <= 0) envoyer();
        else prevu = setTimeout(envoyer, attente);
      };
      this.once("close", () => clearTimeout(prevu));
      Object.defineProperty(this, "flush", { configurable: true, writable: true, enumerable: true, value: flush });
    },
  });
}
module.exports = {
  stripInternalHeaders,
  INTERNAL_HEADERS,
  chacunSesPages,
  arretSansAttente,
  fichiersCompresses,
  envoisGroupes,
};

if (require.main !== module) {
  // Chargé par un test : rien ne démarre.
} else if (n === 1 || !cluster.isPrimary) {
  stripInternalHeaders(require("node:http"));
  chacunSesPages(require("node:http"));
  arretSansAttente(require("node:http"));
  envoisGroupes(require("node:http"));
  fichiersCompresses(require("node:http"), path.join(__dirname, ".next", "static"));
  require(path.join(__dirname, "server.js"));
} else {
  // Mémoire des objets de courte durée doublée (16 → 32 Mo, audit vitesse 360°, lot 7) : une page en crée beaucoup, le
  // nettoyage passe moins souvent. Au plus une centaine de Mo par copie, compris dans la limite du conteneur (2 Go).
  if (heapMb > 0)
    cluster.setupPrimary({
      execArgv: [...process.execArgv, `--max-old-space-size=${heapMb}`, "--max-semi-space-size=32"],
    });
  let stopping = false;
  const restarts = new Map();
  const start = (slot) => {
    const w = cluster.fork({ ALTAIR_WORKER_SLOT: String(slot) });
    w.on("message", (m) => {
      if (m && typeof m === "object" && ("altairSchedulerTick" in m || "altairOubli" in m)) {
        for (const other of Object.values(cluster.workers ?? {})) if (other && other.id !== w.id) other.send(m);
      }
    });
    w.on("exit", (code, signal) => {
      if (stopping) return;
      const k = (restarts.get(slot) ?? 0) + 1;
      restarts.set(slot, k);
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(k - 1, 5));
      console.error(`[cluster] copie ${slot} arrêtée (${signal ?? code}), relance dans ${wait / 1000} s`);
      setTimeout(() => start(slot), wait).unref();
      setTimeout(() => restarts.set(slot, 0), 10 * 60_000).unref();
    });
  };
  for (let i = 1; i <= n; i++) start(i);
  console.info(`[cluster] ${n} copies de l'application démarrées`);
  const stop = (sig) => {
    stopping = true;
    for (const w of Object.values(cluster.workers ?? {})) w?.process.kill(sig);
    setTimeout(() => process.exit(0), 10_000).unref();
    let left = Object.keys(cluster.workers ?? {}).length;
    if (!left) process.exit(0);
    cluster.on("exit", () => {
      if (--left <= 0) process.exit(0);
    });
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}
