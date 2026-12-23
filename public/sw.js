/* ALTAIR : service worker des notifications push (centre de notifications, v0.101).
 * Mon planning sans réseau (audit RH R-16, v0.436) : seules les pages de l'application salarié (/mon-planning) sont gardées
 * sur le téléphone, réseau d'abord, copie gardée en secours ; aucune autre page d'ALTAIR n'est mise en cache. La copie est
 * effacée à la page de connexion (déconnexion ou session expirée). */
// v2 (audit ChatGPT SEC-01, v0.563) : seule la page du planning est gardée, jamais Moi, Documents, Absences, Acompte ou
// Signature (données personnelles) ; la copie v1, qui pouvait les contenir, est effacée à l'activation.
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
const keptOffline = (u) => u.pathname === "/mon-planning" || INVENTORY.test(u.pathname) || MODULE_PAGES.has(u.pathname);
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
  const c = await caches.open(MY_CACHE);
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
        if (new URL(res.url).pathname === "/login") return void (await caches.delete(MY_CACHE));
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
  if (d && d.type === "altair-haccp-preparer" && Array.isArray(d.paths))
    event.waitUntil(prepareHaccp(d.paths.filter((p) => typeof p === "string" && p.startsWith("/haccp"))));
});

/** Wi-Fi affiché sans Internet : la demande reste en suspens. Passé ce délai, la copie gardée s'ouvre (2 s ensuite). */
let slowUntil = 0;
const patience = () => (Date.now() < slowUntil ? 2000 : 8000);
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
    const res = await fetchWithin(event.request, copy ? patience() : 25000);
    const landed = res.url ? new URL(res.url) : url;
    if (res.ok && !res.redirected && haccpKept(landed.pathname)) event.waitUntil(keepHaccp(landed, res.clone()).catch(() => {}));
    else if (landed.pathname === "/login") await caches.delete(MY_CACHE);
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
  // Réponse 200 : l'appli Android remplacerait une réponse 503 par sa propre page « Pas de connexion », sans ces écrans.
  return new Response(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Pas de réseau</title><style>
body{margin:0;background:#fff;color:#13213f;font:16px/1.45 system-ui,-apple-system,sans-serif}
main{max-width:560px;margin:0 auto;padding:max(32px,calc(env(safe-area-inset-top) + 16px)) 20px 32px}
h1{font-size:24px;margin:0 0 8px}h2{font-size:16px;margin:28px 0 12px}p{margin:0 0 20px;color:#4b5468}
a,button{box-sizing:border-box;display:flex;align-items:center;min-height:56px;width:100%;padding:0 18px;border-radius:14px;font:inherit;font-weight:600;text-decoration:none;color:#13213f;border:1px solid #cfd5df;background:#fff;margin:0 0 10px}
button{justify-content:center;border-color:#2c6e2f;background:#2c6e2f;color:#fff}
</style></head><body><main data-haccp-secours><h1>Pas de réseau</h1><p>Cette page a besoin d'Internet. Elle s'ouvrira dès le retour du réseau.</p><button type="button" onclick="location.reload()">Réessayer</button>${links.length ? `<h2>Ces écrans marchent sans réseau</h2>${links.join("")}<p>Vos saisies y sont gardées sur l'appareil et partent toutes seules au retour du réseau.</p>` : ""}</main><script>addEventListener("online",function(){location.reload()})</script></body></html>`,
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

self.addEventListener("activate", (event) =>
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("altair-") && k !== MY_CACHE) await caches.delete(k);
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
    data: { href },
  }));
});

// Pages sans saisie : relues pour montrer l'alerte qui vient d'arriver.
const LIVE_PAGES = new Set(["/notifications", "/mon-planning/notifications", "/haccp"]);
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || "/notifications";
  const url = new URL(href, self.location.origin).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mine = all.filter((c) => new URL(c.url).origin === self.location.origin && "focus" in c);
    // Page déjà ouverte : on y revient. Sinon une nouvelle fenêtre, pour ne pas effacer une saisie en cours ailleurs.
    const same = mine.find((c) => new URL(c.url).pathname === new URL(url).pathname);
    if (same) { await same.focus(); if ((same.url !== url || LIVE_PAGES.has(new URL(url).pathname)) && "navigate" in same) await same.navigate(url); return; }
    try { if (await self.clients.openWindow(url)) return; } catch { /* ouverture refusée : la fenêtre déjà ouverte */ }
    if (mine[0]) { await mine[0].focus(); if ("navigate" in mine[0]) await mine[0].navigate(url); }
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/login") { event.waitUntil(caches.delete(MY_CACHE)); return; }
  if (inHaccp(url.pathname) && !HACCP_FILE.test(url.pathname)) {
    if (req.mode === "navigate") return event.respondWith(haccpPage(event, url));
    // Lien touché dans une page HACCP (navigation interne) : sur un Wi-Fi sans Internet, l'échec rendu au bout du délai fait
    // ouvrir la page entière, donc la copie gardée ou la page de secours. Le préchargement des liens n'est pas concerné.
    if (req.headers.get("RSC") === "1" && !req.headers.has("Next-Router-Prefetch")) {
      event.respondWith((async () => {
        const copy = haccpKept(url.pathname) && (await haccpCopy(url));
        return fetchWithin(req, copy ? patience() : 25000).catch(() => Response.error());
      })());
      return;
    }
  }
  // Pages de Mon planning : réseau d'abord, copie gardée ; hors connexion, la dernière copie.
  if (req.mode === "navigate" && keptOffline(url)) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const landed = new URL(res.url || req.url);
        if (res.ok && !res.redirected && keptOffline(landed)) { const c = await caches.open(MY_CACHE); await c.put(req, res.clone()); }
        else if (landed.pathname === "/login") await caches.delete(MY_CACHE);
        return res;
      } catch {
        const c = await caches.open(MY_CACHE);
        const inv = INVENTORY.test(url.pathname) || MODULE_PAGES.has(url.pathname);
        return (await c.match(req, { ignoreSearch: false })) || (MODULE_PAGES.has(url.pathname) && (await c.match(req, { ignoreSearch: true }))) || (!inv && (await c.match("/mon-planning"))) || new Response(
          inv
            ? "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Hors connexion</title><body style='font-family:system-ui;padding:24px'><h1>Hors connexion</h1><p>Ouvrez une fois cette page avec du réseau : elle restera ouvrable ensuite, même sans connexion.</p></body>"
            : "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Hors connexion</title><body style='font-family:system-ui;padding:24px'><h1>Hors connexion</h1><p>Ouvrez une fois Mon planning avec du réseau : il restera lisible ensuite, même sans connexion.</p></body>",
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
      const c = await caches.open(MY_CACHE);
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { await c.put(req, res.clone()); trimStatic().catch(() => {}); }
      return res;
    })());
  }
});
