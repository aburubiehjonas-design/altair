import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER, PATH_SIG_HEADER, SEARCH_HEADER, signPath } from "@/lib/auth/trusted-path";
import { avecPageDemandee, storeAppFromUserAgent, storeAppRedirect } from "@/lib/pwa/store-apps";
import { companySwitchUrl } from "@/lib/notify/company-link";
import { legacyRedirect } from "@/lib/site/url";
import { proxyRedirectTo } from "@/lib/http/redirect";
import { pageDeLExport } from "@/lib/web/export-exterieur";
import {
  ESTABLISHMENT_COOKIE,
  PAGE_ESTABLISHMENT_HEADER,
  establishmentFromQuery,
  withCookie,
} from "@/lib/web/establishment-choice";

/**
 * Content-Security-Policy avec nonce unique par requête (K-002).
 * Seuls les scripts portant le nonce (Next.js, React, script de thème) peuvent s'exécuter ;
 * 'strict-dynamic' autorise les morceaux chargés par ces scripts.
 * 'wasm-unsafe-eval' (lot 2 Achats, A-18) : permet seulement de compiler du WebAssembly (lecteur de codes-barres ZXing
 * servi par ALTAIR), sans autoriser eval ni aucun script supplémentaire.
 * Les styles en ligne restent permis (attributs style de React) : ils ne peuvent pas exécuter de code.
 */
/** Seules pages qu'ALTAIR affiche dans ses propres pages (cadre) : le fichier d'une facture (v0.540). */
export const SAME_ORIGIN_FRAME = /^\/finance\/factures\/[0-9a-f-]{36}\/fichier$/i;

export function buildCsp(nonce: string, dev: boolean, frameSelf = false): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    frameSelf ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** Témoins de session (compte) et de tablette appairée, en production et en développement (cf. src/lib/auth/session.ts). */
const SESSION_COOKIES = ["__Host-altair_session", "altair_session", "__Host-altair_tablet", "altair_tablet"];

const hasSessionCookie = (request: NextRequest): boolean =>
  request.cookies.getAll().some((c) => SESSION_COOKIES.some((n) => c.name === n || c.name.startsWith(`${n}_`)));

/** Adresse coupée au milieu d'une lettre accentuée (« %E0%A4 ») : illisible, Next répondait « Internal Server Error » tout nu. */
export function unreadablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}

/**
 * Recherche contenant un caractère nul (« %00 ») : la base le refuse et la page tombait en erreur (audit 360°, chantier 07,
 * tour 32). Rend la recherche sans lui, ou `null` s'il n'y en a pas.
 */
export const searchWithoutNul = (search: string): string | null =>
  search.includes("%00") ? search.replaceAll("%00", "") : null;

/** Adresse d'une route /api (et pas une page dont le nom commence par « api »). */
export const isApiPath = (pathname: string): boolean => pathname === "/api" || pathname.startsWith("/api/");

/**
 * Action serveur envoyée depuis un autre site (v0.886, tour 8 du chantier sécurité) : Next la refuse déjà (protection
 * contre les envois d'un autre site), mais répond par une erreur 500 inscrite au journal. Même règle que Next
 * (`action-handler`, origine comparée à `x-forwarded-host` puis `host`), refusée ici en 403 avant tout rendu.
 */
export function foreignActionOrigin(headers: Headers): boolean {
  if (!headers.get("next-action")) return false;
  const origin = headers.get("origin");
  if (origin === null) return false;
  let originHost: string;
  try {
    originHost = origin === "null" ? "null" : new URL(origin).host;
  } catch {
    return true;
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host");
  return !host || originHost !== host;
}

export function proxy(request: NextRequest) {
  if (request.method === "POST" && foreignActionOrigin(request.headers))
    return new NextResponse("Envoi refusé : il ne vient pas d'ALTAIR.", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  // Routes /api (chantier sécurité v0.878) : seulement le contrôle d'adresse illisible, le reste du proxy (pages, CSP,
  // établissement) ne les concerne pas. Une adresse illisible répond 400 en texte, comme une requête mal formée.
  if (isApiPath(request.nextUrl.pathname))
    return unreadablePath(request.nextUrl.pathname)
      ? new NextResponse("Requête invalide.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } })
      : NextResponse.next();
  if (unreadablePath(request.nextUrl.pathname)) return proxyRedirectTo(request, "/page-introuvable", 307);
  const propre = request.method === "GET" ? searchWithoutNul(request.nextUrl.search) : null;
  if (propre !== null && !request.nextUrl.pathname.startsWith("//")) {
    const target = request.nextUrl.clone();
    target.search = propre;
    return NextResponse.redirect(target, 307);
  }
  // Ancienne adresse (altair.klencio.fr) : un visiteur sans session part sur altair.paris (301, v0.342).
  const moved = legacyRedirect({
    method: request.method,
    host: request.headers.get("x-forwarded-host") ?? request.headers.get("host"),
    pathAndQuery: request.nextUrl.pathname + request.nextUrl.search,
    isStoreApp: /\bAltairApp\//.test(request.headers.get("user-agent") ?? ""),
    hasSession: hasSessionCookie(request),
  });
  if (moved) return NextResponse.redirect(moved, 301);
  // Application des stores (v0.333) : elle reste dans son module ; une autre page renvoie au module ou l'explique.
  const storeApp = storeAppFromUserAgent(request.headers.get("user-agent"));
  const away = storeApp && request.method === "GET" ? storeAppRedirect(storeApp, request.nextUrl.pathname) : null;
  if (away) return proxyRedirectTo(request, avecPageDemandee(away, request.nextUrl.pathname), 303);
  // Lien d'un e-mail de notification (« soc= ») : la société de l'alerte s'ouvre d'abord, puis la page.
  const company =
    request.method === "GET" ? companySwitchUrl(request.nextUrl.pathname, request.nextUrl.searchParams) : null;
  if (company) return proxyRedirectTo(request, company, 303);
  // Export complet appelé par un lien d'un autre site : la page de son bouton s'ouvre à la place (C13-152).
  const bouton = pageDeLExport(request.nextUrl.pathname, request.headers);
  if (bouton) return proxyRedirectTo(request, bouton, 303);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce, process.env.NODE_ENV === "development", SAME_ORIGIN_FRAME.test(request.nextUrl.pathname));
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Chemin demandé, lu par les gardes de page (double authentification imposée, pages de tablette), signé : une valeur
  // venue du navigateur est toujours remplacée, et une requête qui ne passe pas ici n'a pas de signature valide.
  const path = request.nextUrl.pathname;
  requestHeaders.set(PATH_HEADER, path);
  requestHeaders.set(PATH_SIG_HEADER, signPath(path, nonce));
  requestHeaders.set(SEARCH_HEADER, request.nextUrl.search);
  requestHeaders.set("Content-Security-Policy", csp);
  // Un seul choix du restaurant (audit UX lot 2c, UX-10) : l'établissement de la page (« ?e= ») est transmis à l'en-tête,
  // qui l'affiche ; il n'est retenu pour tous les modules que s'il vient d'un sélecteur (« choix=1 »), pas d'un simple lien.
  // Valeur vérifiée à la lecture (`rememberedEstablishment` : seulement un établissement accessible au compte).
  requestHeaders.delete(PAGE_ESTABLISHMENT_HEADER);
  const onPage =
    request.method === "GET" && hasSessionCookie(request)
      ? establishmentFromQuery(request.nextUrl.searchParams.get("e"))
      : null;
  if (onPage) requestHeaders.set(PAGE_ESTABLISHMENT_HEADER, onPage);
  const chosen =
    onPage &&
    request.nextUrl.searchParams.get("choix") === "1" &&
    request.cookies.get(ESTABLISHMENT_COOKIE)?.value !== onPage
      ? onPage
      : null;
  if (chosen) requestHeaders.set("cookie", withCookie(request.headers.get("cookie"), ESTABLISHMENT_COOKIE, chosen));
  // Visiteur sans session ni tablette appairée sur « / » : le site public (`/decouvrir`) s'affiche à la place de la redirection vers la connexion.
  // Simple présence du témoin : une session expirée suit le chemin habituel (garde de page, puis /login).
  const anonymousHome = request.nextUrl.pathname === "/" && !hasSessionCookie(request);
  const response = anonymousHome
    ? NextResponse.rewrite(new URL("/decouvrir", request.url), { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  if (chosen)
    response.cookies.set(ESTABLISHMENT_COOKIE, chosen, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  return response;
}

export const config = {
  // Préchargements compris : chaque rendu de page doit recevoir un chemin signé par le proxy.
  // « /api/:path* » : seulement pour refuser proprement une adresse illisible (v0.878).
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest).*)", "/api/:path*"],
};
