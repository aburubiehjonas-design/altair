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
const MODULE_PAGES = new Set(["/haccp", "/haccp/releves", "/haccp/nettoyage", "/achats/accueil", "/achats/catalogue", "/pointeuse/borne", "/tablette"]);
const inMyApp = (u) =>
  u.pathname === "/mon-planning" || u.pathname.startsWith("/mon-planning/") || INVENTORY.test(u.pathname) || MODULE_PAGES.has(u.pathname);
const keptOffline = (u) => u.pathname === "/mon-planning" || INVENTORY.test(u.pathname) || MODULE_PAGES.has(u.pathname);
self.addEventListener("install", () => self.skipWaiting());
// Ménage (audit APP-08) : les anciens caches ALTAIR sont effacés, et les fichiers de l'application gardés pour Mon planning
// sont limités aux plus récents (chaque mise en ligne en ajoute de nouveaux).
const MAX_STATIC = 120;
async function trimStatic() {
  const c = await caches.open(MY_CACHE);
  const keys = (await c.keys()).filter((r) => !inMyApp(new URL(r.url)));
  for (const r of keys.slice(0, Math.max(0, keys.length - MAX_STATIC))) await c.delete(r);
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
