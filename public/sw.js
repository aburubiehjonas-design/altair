/* ALTAIR : service worker des notifications push (centre de notifications, v0.101).
 * Mon planning sans réseau (audit RH R-16, v0.436) : seules les pages de l'application salarié (/mon-planning) sont gardées
 * sur le téléphone, réseau d'abord, copie gardée en secours ; aucune autre page d'ALTAIR n'est mise en cache. La copie est
 * effacée à la page de connexion (déconnexion ou session expirée). */
// v2 (audit ChatGPT SEC-01, v0.563) : seule la page du planning est gardée, jamais Moi, Documents, Absences, Acompte ou
// Signature (données personnelles) ; la copie v1, qui pouvait les contenir, est effacée à l'activation. S'y ajoute l'écran
// Pointer (tour 154) : nom du restaurant et boutons, pour pointer en arrivant dans une cave ou un sous-sol sans réseau.
const MY_CACHE = "altair-mon-planning-v2";
// Inventaire en cours sans réseau (audit Achats du 18/12/2026, AC-08, v0.589) : la page d'un inventaire (quantités et
// produits, aucune donnée personnelle) est gardée comme Mon planning, pour se recharger dans une cave ou une chambre froide.
const INVENTORY = /^\/stocks\/inventaires\/[0-9a-f-]{36}$/;
// Démarrage sans réseau des applis des stores (AP2-05, audit applis v0.705, lot 3) : les pages d'arrivée de HACCP (accueil
// et relevés), COMMANDE (accueil et commander) et de la borne POINTEUSE sont gardées comme Mon planning. Sans réseau, l'appli
// rouvre la dernière copie au lieu de « Pas de connexion », et la saisie part dans la file d'attente de la page (relevés,
// panier, pointages), envoyée au retour du réseau. Aucune donnée personnelle (pas de fiche, de document ni de salaire).
// Les pages HACCP ont leurs propres règles plus bas (haccpPage).
const MODULE_PAGES = new Set(["/achats/accueil", "/achats/catalogue", "/pointeuse/borne", "/tablette"]);
const inMyApp = (u) =>
  u.pathname === "/mon-planning" || u.pathname.startsWith("/mon-planning/") || INVENTORY.test(u.pathname) || MODULE_PAGES.has(u.pathname) || inHaccp(u.pathname);
const keptOffline = (u) => INVENTORY.test(u.pathname) || MODULE_PAGES.has(u.pathname);
/* Mémoire de l'appareil pleine, ou stockage refusé par le navigateur (appli HACCP, tour 237) : rien n'est gardé, mais ce qui
 * vient du réseau s'ouvre quand même. Avant, l'échec de la copie faisait perdre la page et ses fichiers, réseau présent. */
const SANS_STOCKAGE = { match: async () => undefined, keys: async () => [], put: async () => {}, delete: async () => false };
const ouvrirCopies = () => caches.open(MY_CACHE).catch(() => SANS_STOCKAGE);
const effacerCopies = () => caches.delete(MY_CACHE).catch(() => false);
/** Range une copie. Une réponse coupée en route reste une panne de réseau : la dernière copie doit alors s'ouvrir. */
const ranger = (c, k, res) =>
  c.put(k, res).catch((e) => {
    if (e && (e.name === "TypeError" || e.name === "AbortError")) throw e;
  });
self.addEventListener("install", () => self.skipWaiting());
// Ménage (audit APP-08) : les anciens caches ALTAIR sont effacés, et les fichiers de l'application gardés pour Mon planning
// sont limités aux plus récents (chaque mise en ligne en ajoute de nouveaux).
const MAX_STATIC = 120;
let dernierMenage = 0;
async function trimStatic() {
  if (Date.now() - dernierMenage < 60000) return;
  const c = await caches.open(MY_CACHE);
  const all = await c.keys();
  const files = all.filter((r) => !inMyApp(new URL(r.url)));
  if (files.length <= MAX_STATIC) return;
  dernierMenage = Date.now();
  // Les fichiers dont une page gardée a besoin restent (v0.896) : avant, les plus anciens partaient d'abord, donc ceux que
  // toutes les pages partagent, et la copie s'ouvrait sans réseau avec des boutons morts.
  const needed = new Set();
  for (const r of all) if (inMyApp(new URL(r.url))) for (const f of filesOf(await (await c.match(r)).text())) needed.add(f);
  const free = files.filter((r) => !needed.has(new URL(r.url).pathname));
  for (const r of free.slice(0, files.length - MAX_STATIC)) await c.delete(r);
}
/** Fichiers de l'application cités par une page : balises (« /_next/static/… ») et données de React (« static/chunks/… »). */
function filesOf(html) {
  const out = new Set();
  for (const m of html.matchAll(/(?:\/_next\/)?static\/(?:chunks|css|media)\/[\w./~-]+\.(?:js|css|woff2)/g))
    out.add(m[0].startsWith("/_next/") ? m[0] : `/_next/${m[0]}`);
  return out;
}

/* HACCP sans réseau (chantier appli HACCP du 23/12, v0.896). En chambre froide, une tuile touchée depuis l'accueil menait à
 * une page d'erreur si l'écran n'avait pas déjà été ouvert ce jour-là. Les écrans qui savent garder une saisie sur l'appareil
 * sont donc préparés d'avance (message envoyé par les pages HACCP), et toute autre page HACCP demandée sans réseau rend une
 * page de secours qui propose ces écrans. Rangement : une copie par écran et par établissement (« ?e= »), la plus récente. */
const HACCP_KEPT = new Map([
  ["/haccp", "Aujourd'hui"],
  ["/haccp/releves", "Relevés de température"],
  ["/haccp/nettoyage", "Nettoyage"],
  ["/haccp/huiles", "Huiles de friture"],
  ["/haccp/refroidissement", "Refroidissement"],
  ["/haccp/checklists", "Contrôles"],
]);
const HACCP_LIST = /^\/haccp\/checklists\/[0-9a-f-]{36}$/;
const HACCP_FILE = /\/(?:pdf|export|fichier|photo|signature|attestation|version|document)(?:\/|$)/;
const haccpKept = (p) => HACCP_KEPT.has(p) || HACCP_LIST.test(p);
const inHaccp = (p) => p === "/haccp" || p.startsWith("/haccp/");
const FRESH_MS = 20 * 60 * 1000; // une copie de moins de 20 minutes n'est pas redemandée au serveur
const OLD_MS = 7 * 24 * 3600 * 1000;
const dateOf = (res) => Date.parse(res.headers.get("x-altair-garde") || res.headers.get("date") || "") || 0;

/** Garde une page HACCP. Rien n'est gardé pour « Qui êtes-vous ? » (sans réseau, aucun prénom ne pourrait y être choisi). */
async function keepHaccp(url, res) {
  if ([...url.searchParams.keys()].some((k) => k !== "e")) return null;
  const html = await res.text();
  if (html.includes("data-haccp-gate")) return null;
  const headers = new Headers(res.headers);
  for (const h of ["content-encoding", "content-length", "vary", "set-cookie"]) headers.delete(h);
  headers.set("x-altair-garde", new Date().toISOString());
  const c = await caches.open(MY_CACHE);
  await c.put(url.pathname + url.search, new Response(html, { status: 200, headers }));
  return html;
}
/** Dernière copie d'un écran HACCP ; jamais celle d'un autre établissement que celui demandé. */
async function haccpCopy(url) {
  const c = await ouvrirCopies();
  const e = url.searchParams.get("e");
  let best = null;
  for (const r of await c.keys()) {
    const u = new URL(r.url);
    if (u.pathname !== url.pathname) continue;
    const other = u.searchParams.get("e");
    if (e && other && e !== other) continue;
    const res = await c.match(r, { ignoreVary: true });
    if (res && (!best || dateOf(res) > dateOf(best))) best = res;
  }
  return best;
}
/** Prépare les écrans du jour, l'un après l'autre, avec les fichiers qui les font marcher. */
let preparing = false;
async function prepareHaccp(paths) {
  if (preparing) return;
  preparing = true;
  try {
    const c = await caches.open(MY_CACHE);
    for (const r of await c.keys())
      if (inHaccp(new URL(r.url).pathname) && Date.now() - dateOf(await c.match(r, { ignoreVary: true })) > OLD_MS) await c.delete(r);
    const todo = paths.map((p) => new URL(p, self.location.origin)).filter((u) => u.origin === self.location.origin && haccpKept(u.pathname));
    const seen = new Set();
    while (todo.length && seen.size < 16) {
      const url = todo.shift();
      if (seen.has(url.pathname)) continue;
      seen.add(url.pathname);
      const had = await haccpCopy(url);
      let html = had && Date.now() - dateOf(had) < FRESH_MS ? await had.text() : null;
      if (!html) {
        const res = await fetch(url.href, { credentials: "same-origin" });
        if (new URL(res.url).pathname === "/login") return void (await effacerCopies());
        if (!res.ok || res.redirected) continue;
        html = await keepHaccp(url, res);
        if (!html) return; // plus personne de choisi sur la tablette
      }
      for (const f of filesOf(html)) {
        if (await c.match(f)) continue;
        const res = await fetch(f);
        if (res.ok) await c.put(f, res);
      }
      if (url.pathname === "/haccp/checklists")
        for (const m of html.matchAll(/href="(\/haccp\/checklists\/[0-9a-f-]{36})"/g)) todo.push(new URL(m[1], self.location.origin));
    }
    await trimStatic();
  } catch {
    /* réseau perdu en route : la prochaine page HACCP ouverte reprendra */
  } finally {
    preparing = false;
  }
}
self.addEventListener("message", (event) => {
  const d = event.data;
  if (d === "garder-planning") event.waitUntil(keepPlanning().catch(() => {}));
  if (d === "copie-gardee") event.ports[0]?.postMessage(servedCopies.has(event.source && event.source.id));
  if (d && d.type === "altair-haccp-preparer" && Array.isArray(d.paths))
    event.waitUntil(prepareHaccp(d.paths.filter((p) => typeof p === "string" && p.startsWith("/haccp"))));
});

/** Wi-Fi affiché sans Internet : la demande reste en suspens. Passé ce délai, la copie gardée s'ouvre (2 s ensuite). */
let slowUntil = 0;
const patience = () => (Date.now() < slowUntil ? 2000 : 8000);
// Écran sans copie (tour 94) : après un premier échec de 25 s, la page entière est redemandée. 10 s de plus suffisent avant
// la page de secours ; avant, la personne attendait 50 s devant l'ancien écran.
const patienceSansCopie = () => (Date.now() < slowUntil ? 10000 : 25000);
async function fetchWithin(req, ms) {
  const stop = new AbortController();
  let late = false;
  const t = setTimeout(() => {
    late = true;
    slowUntil = Date.now() + 60000;
    stop.abort();
  }, ms);
  try {
    const res = await fetch(req, { signal: stop.signal });
    slowUntil = 0;
    return res;
  } catch (e) {
    if (late) throw new TypeError("Délai dépassé");
    throw e;
  } finally {
    clearTimeout(t);
  }
}
async function haccpPage(event, url) {
  const copy = haccpKept(url.pathname) ? await haccpCopy(url) : null;
  try {
    const res = await fetchWithin(event.request, copy ? patience() : patienceSansCopie());
    const landed = res.url ? new URL(res.url) : url;
    if (res.ok && !res.redirected && haccpKept(landed.pathname)) event.waitUntil(keepHaccp(landed, res.clone()).catch(() => {}));
    else if (landed.pathname === "/login") await effacerCopies();
    return res;
  } catch {
    return copy || haccpFallback(url);
  }
}
const esc = (s) => s.replace(/[&<>"]/g, (x) => `&#${x.charCodeAt(0)};`);
async function haccpFallback(url) {
  const links = [];
  for (const [p, label] of HACCP_KEPT) {
    const u = new URL(p + (url.searchParams.get("e") ? `?e=${encodeURIComponent(url.searchParams.get("e"))}` : ""), self.location.origin);
    if (p !== url.pathname && (await haccpCopy(u))) links.push(`<a href="${esc(u.pathname + u.search)}">${esc(label)}</a>`);
  }
  // Restaurant jamais ouvert sur cet appareil avec du réseau (tour 30) : sans ce retour, l'appli iPhone, qui n'a pas de bouton
  // « retour », restait bloquée ici jusqu'au réseau.
  const autre = !links.length && url.searchParams.get("e") && (await haccpCopy(new URL("/haccp", self.location.origin)));
  // Wi-Fi resté « connecté » : aucun signal « online » n'arrive à son retour, la page demande donc au serveur toutes les 10 s.
  // Réponse 200 : l'appli Android remplacerait une réponse 503 par sa propre page « Pas de connexion », sans ces écrans.
  return new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Pas de réseau</title><style>
body{margin:0;background:#fff;color:#13213f;font:16px/1.45 system-ui,-apple-system,sans-serif}
main{max-width:560px;margin:0 auto;padding:max(32px,calc(env(safe-area-inset-top) + 16px)) 20px 32px}
h1{font-size:24px;margin:0 0 8px}h2{font-size:16px;margin:28px 0 12px}p{margin:0 0 20px;color:#4b5468}
a,button{box-sizing:border-box;display:flex;align-items:center;min-height:56px;width:100%;padding:0 18px;border-radius:14px;font:inherit;font-weight:600;text-decoration:none;color:#13213f;border:1px solid #cfd5df;background:#fff;margin:0 0 10px}
button{justify-content:center;border-color:#2c6e2f;background:#2c6e2f;color:#fff}
</style></head><body><main data-haccp-secours><h1>Pas de réseau</h1><p>Cette page a besoin d'Internet. Elle s'ouvrira dès le retour du réseau.</p><button type="button" onclick="location.reload()">Réessayer</button>${links.length ? `<h2>Ces écrans marchent sans réseau</h2>${links.join("")}<p>Vos saisies y sont gardées sur l'appareil et partent toutes seules au retour du réseau.</p>` : ""}${autre ? `<h2>Ce restaurant n'a pas encore été ouvert sur cet appareil</h2><a href="/haccp">Revenir au dernier restaurant ouvert</a>` : ""}</main><script>addEventListener("online",function(){location.reload()});setInterval(function(){if(!document.hidden)fetch("/api/health",{cache:"no-store"}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},10000)</script></body></html>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

self.addEventListener("activate", (event) =>
  event.waitUntil((async () => {
    const noms = await caches.keys().catch(() => []);
    for (const k of noms) if (k.startsWith("altair-") && k !== MY_CACHE) await caches.delete(k).catch(() => {});
    await trimStatic().catch(() => {});
    await self.clients.claim();
  })()),
);

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "ALTAIR", body: event.data ? event.data.text() : "" }; }
  const title = typeof data.title === "string" && data.title ? data.title : "ALTAIR";
  // Lien interne seulement (chemin commençant par une seule barre oblique).
  const href = typeof data.href === "string" && /^\/(?!\/)/.test(data.href) ? data.href : "/notifications";
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof data.body === "string" ? data.body : "",
    icon: "/brand/icon-192.png",
    badge: "/brand/icon-192.png",
    tag: typeof data.tag === "string" ? data.tag : undefined,
    // Même alerte renvoyée : elle sonne à nouveau. Résumés et avis (« discret ») : sans son.
    renotify: typeof data.tag === "string" && data.level !== "discret",
    silent: data.level === "discret",
    lang: "fr",
    data: { href, notice: typeof data.notice === "string" ? data.notice : null },
  }));
});

/** Alerte touchée : lue dans la cloche, avec ses répétitions. */
const lue = (id) => (id ? fetch(`/api/notifications/lue?n=${encodeURIComponent(id)}`, { method: "POST" }).catch(() => {}) : null);
// Pages sans saisie : relues pour montrer l'alerte qui vient d'arriver.
const LIVE_PAGES = new Set(["/notifications", "/mon-planning/notifications", "/haccp"]);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || "/notifications";
  const notice = event.notification.data && event.notification.data.notice;
  let url = new URL(href, self.location.origin).href;
  // Personne de plusieurs sociétés : l'adresse passe par « ouvrir », la page à retrouver est dans « vers ».
  const via = new URL(url).pathname === "/api/notifications/ouvrir";
  const page = via ? new URL(new URL(url).searchParams.get("vers") || "/notifications", self.location.origin).pathname : new URL(url).pathname;
  event.waitUntil((async () => {
    // Touchée = lue : la cloche de la page qui s'ouvre ne la compte plus. Une demi-seconde au plus, l'ouverture n'attend pas le réseau.
    const read = lue(notice);
    if (read) {
      event.waitUntil(read);
      const res = await Promise.race([read, new Promise((r) => setTimeout(r, 500))]);
      // Déconnecté (C16-132) : l'adresse garde l'alerte, comme le lien d'un e-mail, et elle est lue après la connexion.
      if (res && res.status === 401) {
        const u = new URL(url);
        u.searchParams.set("avis", notice);
        url = u.href;
      }
    }
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mine = all.filter((c) => new URL(c.url).origin === self.location.origin && "focus" in c);
    // Page déjà ouverte : on y revient. Sinon une nouvelle fenêtre, pour ne pas effacer une saisie en cours ailleurs.
    const same = mine.find((c) => new URL(c.url).pathname === page);
    if (same) { await same.focus(); if ((same.url !== url || LIVE_PAGES.has(page)) && "navigate" in same) await same.navigate(url); return; }
    try { if (await self.clients.openWindow(url)) return; } catch { /* ouverture refusée : la fenêtre déjà ouverte */ }
    if (mine[0]) { await mine[0].focus(); if ("navigate" in mine[0]) await mine[0].navigate(url); }
  })());
});

/* ── Mon planning (appli PLANNING des salariés) ─────────────────────────── */
// L'appli des stores s'ouvre sur « /planning », qui renvoie un salarié vers « /mon-planning » : sans réseau, cette redirection
// ne peut pas se faire. Ces adresses rendent donc la copie de « /mon-planning » si elle existe (chantier du 23/12/2026).
const PLANNING_START = new Set(["/", "/planning", "/moi", "/mon-planning"]);
/** Wi-Fi affiché mais sans internet : au-delà, la copie gardée s'affiche (jamais d'attente sans fin devant un écran vide). */
const PLANNING_WAIT_MS = 6000;
/** Pages rendues depuis la copie : le bandeau « page enregistrée » le demande, même quand le téléphone se dit connecté. */
const servedCopies = new Set();
/** Lundi de la semaine (« AAAA-MM-JJ ») à Paris ; `weeks` semaines plus tard. */
function parisMonday(weeks = 0) {
  const d = new Date(`${new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" })}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 7 * weeks);
  return d.toISOString().slice(0, 10);
}
const POINTER = "/mon-planning/pointer";
/** L'écran Pointer sans le code d'une borne (?b=…&t=…), qui ne vaut que quelques secondes. */
const isPointer = (u) => u.pathname === POINTER && !u.search;
const weekUrl = (monday) => `/mon-planning?date=${monday}`;
/** Copie du planning pour cette adresse, ou undefined. Une copie faite la semaine passée laisse la place à celle de cette semaine. */
// Téléphone perdu, vendu ou jamais reconnecté (tour 257) : la copie s'ouvrait encore des mois après, avec les noms des
// collègues. Elle ne porte que deux semaines : passé 14 jours, il n'y reste rien d'utile, elle est effacée.
const PLANNING_OLD_MS = 14 * 86400000;
async function planningMatch(c, key) {
  const res = await c.match(key);
  if (!res || !(Date.now() - Date.parse(res.headers.get("Date") || "") > PLANNING_OLD_MS)) return res;
  await c.delete(key);
}
async function planningCopy(c, url) {
  if (url.pathname === "/mon-planning" && url.search) return planningMatch(c, url.pathname + url.search);
  const main = await planningMatch(c, "/mon-planning");
  const made = main && Date.parse(main.headers.get("Date") || "");
  if (main && made >= Date.parse(`${parisMonday()}T00:00:00Z`)) return main;
  return (await planningMatch(c, weekUrl(parisMonday()))) || main;
}
/* Aide demandée sans réseau (tour 209) : au sous-sol, une brûlure ou un feu n'attend pas le Wi-Fi. Un appel n'a pas besoin
 * d'Internet : les numéros à toucher et les premiers gestes, les mêmes que dans `src/lib/ialtair/urgences.ts`. */
const URGENCES = [
  ["Feu", "Jamais d'eau sur l'huile. Si le feu n'est pas petit, faites sortir tout le monde, fermez les portes et appelez le 18."],
  ["Odeur de gaz", "Aucune flamme, aucun interrupteur, aucun téléphone à l'intérieur. Ouvrez, sortez tous, puis appelez le 18 de dehors."],
  ["Brûlure", "Sous l'eau du robinet tempérée, jusqu'à ce que la douleur passe. Rien d'autre sur la peau."],
  ["Coupure", "Appuyez fort avec un linge propre, sans relâcher. Ça coule beaucoup : appelez le 15."],
  ["Une personne s'étouffe", "Elle ne peut plus parler ni tousser : 5 claques dans le dos, puis 5 pressions au-dessus du nombril. Recommencez, et faites appeler le 15."],
  ["Une personne ne répond plus", "Appelez le 15 et mettez le haut-parleur. Elle ne respire pas : massage cardiaque, guidé par les secours."],
];
/** Wi-Fi affiché mais sans internet : une urgence ne se lit pas après une minute d'attente. */
const AIDE_WAIT_MS = 10000;
const aideSansReseau = (planning) =>
  new Response(
    `<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,viewport-fit=cover"><title>Aide sans réseau</title><style>body{font-family:system-ui,sans-serif;background:#f7f8fb;color:#101b33;margin:0;padding:max(24px,env(safe-area-inset-top)) 16px 32px;box-sizing:border-box}main{max-width:32rem;margin:0 auto}h1{font-size:1.4rem;margin:0 0 8px}h2{font-size:1.05rem;margin:24px 0 8px}p{line-height:1.5;color:#3d485c;margin:0 0 12px}dl{margin:0;background:#fff;border:1px solid #dfe3ec;border-radius:16px;padding:4px 16px}dt{font-weight:600;margin-top:12px}dd{margin:2px 0 12px;line-height:1.5;color:#3d485c}.n{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}a{display:block;text-align:center;line-height:48px;border-radius:12px;background:#fff;color:#101b33;border:1px solid #8a94a8;text-decoration:none;font-weight:600;margin-top:8px}.n a{background:#a93208;border-color:#a93208;color:#fff;margin:0}</style><main data-aide-sans-reseau><h1>L'aide a besoin de réseau</h1><p>Elle s'ouvrira dès son retour. Quelqu'un est en danger ? Un appel marche sans Internet.</p><h2>Appeler les secours</h2><div class=n><a href="tel:15">15, Samu</a><a href="tel:18">18, pompiers</a><a href="tel:17">17, police</a><a href="tel:112">112, partout</a></div><p>Pas de barre sur le téléphone ? Montez ou sortez, ou prenez le téléphone fixe.</p><h2>Les premiers gestes</h2><dl>${URGENCES.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join("")}</dl>${planning ? '<a href="/mon-planning">Voir mon planning gardé</a>' : ""}<a href="">Réessayer</a></main><script>addEventListener("online",()=>location.reload())</script></html>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
// Wi-Fi resté « connecté » : aucun signal « online » n'arrive à son retour, la page demande donc au serveur (tour 241).
const planningNotice = (title, text, back) =>
  new Response(
    `<!doctype html><html lang=fr><meta charset=utf-8><meta name=viewport content="width=device-width,viewport-fit=cover"><title>${title}</title><style>body{font-family:system-ui,sans-serif;background:#f7f8fb;color:#101b33;margin:0;display:grid;min-height:100dvh;place-items:center;padding:24px;box-sizing:border-box}main{max-width:26rem;background:#fff;border:1px solid #dfe3ec;border-radius:16px;padding:24px}h1{font-size:1.2rem;margin:0 0 8px}p{line-height:1.5;color:#4a5568;margin:0 0 16px}a{display:block;text-align:center;line-height:48px;border-radius:12px;background:#0f3a78;color:#fff;text-decoration:none;font-weight:600}a+a{margin-top:8px;background:#fff;color:#101b33;border:1px solid #cfd5e1}</style><main><h1>${title}</h1><p>${text}</p>${back ? '<a href="/mon-planning">Voir mon planning gardé</a>' : ""}<a href="">Réessayer</a></main><script>addEventListener("online",()=>location.reload());setInterval(()=>{if(!document.hidden)fetch("/api/health",{cache:"no-store"}).then(r=>{if(r.ok)location.reload()}).catch(()=>{})},10000)</script></html>`,
    // 200 et non 503 : l'appli Android remplace une page en erreur par son propre écran « Pas de connexion ».
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
const planningKept = (c, url) =>
  PLANNING_START.has(url.pathname) ? planningCopy(c, url) : isPointer(url) ? c.match(POINTER) : Promise.resolve(undefined);
/** Lien touché dans l'appli vers un écran gardé (tour 198) : sans réponse, l'échec fait ouvrir la page entière, donc la copie. */
async function planningLink(req, url) {
  const ecran = new URL(url);
  ecran.searchParams.delete("_rsc");
  // Même écran relu en arrière-plan (retour dans l'appli) : le recharger effacerait une signature en cours de tracé.
  if (req.referrer && new URL(req.referrer).pathname + new URL(req.referrer).search === ecran.pathname + ecran.search) return fetch(req);
  if (!(await planningKept(await ouvrirCopies(), ecran))) return fetch(req);
  return fetchWithin(req, patience()).catch(() => Response.error());
}
async function planningPage(event, url) {
  const c = await ouvrirCopies();
  const copy = await planningKept(c, url);
  const network = fetch(event.request).then(async (res) => {
    if (url.pathname === "/mon-planning") {
      const landed = new URL(res.url || url.href);
      if (res.ok && !res.redirected && landed.pathname === "/mon-planning") await ranger(c, event.request, res.clone());
      else if (landed.pathname === "/login") await effacerCopies();
    } else if (isPointer(url)) await keepPointer(c, res, url.href);
    return res;
  });
  // La réponse tardive met quand même la copie à jour.
  event.waitUntil(network.catch(() => {}));
  try {
    if (!copy && url.pathname !== "/mon-planning/aide") return await network;
    return await Promise.race([
      network,
      new Promise((_, ko) => setTimeout(() => ko(new Error("trop long")), !copy ? AIDE_WAIT_MS : Date.now() < slowUntil ? 2000 : PLANNING_WAIT_MS)),
    ]);
  } catch {
    if (copy) {
      if (event.resultingClientId) servedCopies.add(event.resultingClientId);
      return copy;
    }
    const kept = await planningCopy(c, new URL("/mon-planning", url.origin));
    if (url.pathname === "/mon-planning" && !kept)
      return planningNotice("Hors connexion", "Ouvrez une fois Mon planning avec du réseau : il restera lisible ensuite, même sans connexion.", false);
    if (url.pathname === "/mon-planning")
      return planningNotice("Semaine non gardée", "Sans réseau, seules cette semaine et la suivante sont gardées sur ce téléphone.", true);
    if (url.pathname === "/mon-planning/aide") return aideSansReseau(!!kept);
    if (url.pathname.startsWith("/mon-planning/"))
      return planningNotice("Hors connexion", "Cette page a besoin de réseau.", !!kept);
    // Responsable : le planning de l'équipe n'est jamais gardé sur le téléphone (noms, congés). Avant : l'erreur du navigateur.
    return planningNotice("Pas de réseau", "Cette page a besoin d'Internet. Elle s'ouvrira toute seule dès le retour du réseau.", !!kept);
  }
}
/** Garde l'écran Pointer, ou retire sa copie quand le restaurant a coupé le pointage au téléphone (retour au planning). */
async function keepPointer(c, res, asked) {
  const landed = new URL(res.url || asked, self.location.origin).pathname;
  if (landed === "/login") return void (await effacerCopies());
  // Le navigateur suit lui-même les redirections d'une page : ici, elle n'a ni adresse d'arrivée ni statut.
  if (res.type !== "opaqueredirect" && !res.ok) return;
  if (res.type === "opaqueredirect" || landed !== POINTER) return void (await c.delete(POINTER));
  const html = await res.clone().text();
  await ranger(c, POINTER, new Response(html, { status: 200, headers: res.headers }));
  return html;
}
/** Cette semaine et la suivante, avec les fichiers dont elles ont besoin : prêtes dès la première connexion. */
async function keepPlanning() {
  const c = await caches.open(MY_CACHE);
  const weeks = [weekUrl(parisMonday()), weekUrl(parisMonday(1))];
  const files = new Set();
  const noter = (html) => {
    for (const f of filesOf(html)) files.add(f);
    for (const m of html.matchAll(/\/brand\/[\w./-]+\.(?:svg|png)/g)) files.add(m[0]);
  };
  for (const path of ["/mon-planning", ...weeks]) {
    // Page que la personne vient d'ouvrir, déjà rangée : la redemander aussitôt faisait un planning de trop à préparer, pour
    // toute l'équipe en même temps quand une semaine est publiée (tour 258).
    const had = path === "/mon-planning" && (await c.match(path));
    if (had && Math.abs(Date.now() - Date.parse(had.headers.get("Date") || "")) < 20000) {
      noter(await had.text());
      continue;
    }
    const res = await fetch(path, { credentials: "same-origin", headers: { Accept: "text/html" } });
    const landed = new URL(res.url).pathname;
    if (landed === "/login") return void (await effacerCopies());
    if (!res.ok || landed !== "/mon-planning") return;
    // Réponse recopiée : une réponse venue d'une redirection ne peut pas servir à ouvrir une page.
    const html = await res.text();
    await c.put(path, new Response(html, { status: 200, headers: res.headers }));
    noter(html);
  }
  const punch = await fetch(POINTER, { credentials: "same-origin", headers: { Accept: "text/html" } }).catch(() => null);
  const html = punch && (await keepPointer(c, punch, POINTER));
  if (html) for (const f of filesOf(html)) files.add(f);
  for (const f of files) if (!(await c.match(f))) await c.add(f).catch(() => {});
  await trimStatic();
  // Semaines passées ouvertes auparavant : inutiles hors ligne, elles ne s'accumulent plus.
  for (const r of await c.keys()) {
    const u = new URL(r.url);
    if (u.pathname === "/mon-planning" && u.search && !weeks.includes(u.pathname + u.search)) await c.delete(r);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/login") { event.waitUntil(effacerCopies()); return; }
  if (inHaccp(url.pathname) && !HACCP_FILE.test(url.pathname)) {
    if (req.mode === "navigate") return event.respondWith(haccpPage(event, url));
    // Lien touché dans une page HACCP (navigation interne) : sur un Wi-Fi sans Internet, l'échec rendu au bout du délai fait
    // ouvrir la page entière, donc la copie gardée ou la page de secours. Le préchargement des liens n'est pas concerné.
    if (req.headers.get("RSC") === "1" && !req.headers.has("Next-Router-Prefetch")) {
      event.respondWith((async () => {
        const copy = haccpKept(url.pathname) && (await haccpCopy(url));
        return fetchWithin(req, copy ? patience() : patienceSansCopie()).catch(() => Response.error());
      })());
      return;
    }
  }
  // Mon planning (appli PLANNING) : réseau d'abord ; sans réseau ou sans réponse, la dernière copie gardée.
  if (req.mode === "navigate" && (PLANNING_START.has(url.pathname) || url.pathname.startsWith("/mon-planning/"))) {
    event.respondWith(planningPage(event, url));
    return;
  }
  if (req.headers.get("RSC") === "1" && !req.headers.has("Next-Router-Prefetch") && (url.pathname === "/mon-planning" || url.pathname === POINTER)) {
    event.respondWith(planningLink(req, url));
    return;
  }
  // L'aide du gérant : jamais gardée, mais sans réseau les urgences s'affichent (tour 209).
  if (req.mode === "navigate" && url.pathname === "/aide") {
    const attente = new Promise((_, ko) => setTimeout(() => ko(new Error("trop long")), AIDE_WAIT_MS));
    event.respondWith(Promise.race([fetch(req), attente]).catch(() => aideSansReseau(false)));
    return;
  }
  // Pages d'arrivée des autres modules et inventaire : réseau d'abord ; hors connexion, la dernière copie.
  if (req.mode === "navigate" && keptOffline(url)) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const landed = new URL(res.url || req.url);
        if (res.ok && !res.redirected && keptOffline(landed)) { const c = await ouvrirCopies(); await ranger(c, req, res.clone()); }
        else if (landed.pathname === "/login") await effacerCopies();
        return res;
      } catch {
        const c = await ouvrirCopies();
        return (await c.match(req, { ignoreSearch: false })) || (MODULE_PAGES.has(url.pathname) && (await c.match(req, { ignoreSearch: true }))) || new Response(
          "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Hors connexion</title><body style='font-family:system-ui;padding:24px'><h1>Hors connexion</h1><p>Ouvrez une fois cette page avec du réseau : elle restera ouvrable ensuite, même sans connexion.</p></body>",
          { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
    })());
    return;
  }
  // Fichiers de l'application (immuables) demandés par une page de Mon planning : gardés pour s'afficher hors connexion.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/")) {
    let from = null;
    try { from = req.referrer ? new URL(req.referrer) : null; } catch { from = null; }
    if (!from || !inMyApp(from)) return;
    event.respondWith((async () => {
      const c = await ouvrirCopies();
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { await ranger(c, req, res.clone()); trimStatic().catch(() => {}); }
      return res;
    })());
  }
});
