import type { Event, Exception } from "@sentry/core";
import type { ServerRuntimeClient } from "@sentry/core/server";
import { DomainError } from "@/lib/errors";
import { storeAppFromUserAgent, storeAppVersion } from "@/lib/pwa/store-apps";
import { SUIVI_ERREURS_DEBUT } from "@/lib/site/legal";
import { estErreurNouvelleVersion } from "@/lib/web/nouvelle-version";
import { masquerEcran, masquerTexte } from "./masquer";
import { pileSentry } from "./pile";

/**
 * Suivi des erreurs dans Sentry (v0.837.1, demande de Jonas du 23/12/2026, ADR-389).
 *
 * Tout part du serveur : le navigateur et les applis n'appellent jamais Sentry (rien à charger, rien à ouvrir dans la CSP,
 * l'adresse IP des personnes reste chez ALTAIR). L'événement est construit ici champ par champ : type et message masqué,
 * pile, écran, version, appareil. Ni compte, ni restaurant, ni requête, ni cookie, ni texte saisi.
 *
 * Éteint sans `SENTRY_DSN` (développement, tests, CI) et avant `SUIVI_ERREURS_DEBUT` (30 jours d'annonce aux restaurants) :
 * rien n'est chargé ni envoyé.
 */
export type Origine = "serveur" | "navigateur" | "journal";
export type Contexte = {
  origine: Origine;
  /** Écran ou route : modèle (« /rh/salaries/[id] ») ou chemin déjà sans identifiant. */
  ecran?: string;
  module?: string;
  action?: string;
  userAgent?: string | null;
};

/** Offre gratuite de Sentry : 5 000 erreurs par mois. Plafonds par processus et par jour (2 copies du serveur). */
export const MAX_PAR_ERREUR = 5;
export const MAX_PAR_JOUR: Record<"serveur" | "navigateur", number> = { serveur: 50, navigateur: 25 };
const JOUR = 86_400_000;
let jour = 0;
const total = { serveur: 0, navigateur: 0 };
const parErreur = new Map<string, number>();

/** Même erreur : 5 fois par jour ; budget séparé pour le navigateur, dont l'envoi est ouvert à tous sans compte. */
export function autoriser(cle: string, source: "serveur" | "navigateur", maintenant = Date.now()): boolean {
  const j = Math.floor(maintenant / JOUR);
  if (j !== jour) {
    jour = j;
    total.serveur = total.navigateur = 0;
    parErreur.clear();
  }
  const n = parErreur.get(cle) ?? 0;
  if (n >= MAX_PAR_ERREUR || total[source] >= MAX_PAR_JOUR[source]) return false;
  parErreur.set(cle, n + 1);
  total[source]++;
  return true;
}

/** Refus attendus et mécanismes de Next.js (redirection, page introuvable) : ce ne sont pas des pannes. */
export function estAttendue(e: unknown): boolean {
  if (e instanceof DomainError) return true;
  const digest = (e as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && /^(NEXT_|DYNAMIC_SERVER_USAGE|BAILOUT_)/.test(digest);
}

/** Coupures de réseau, extensions du navigateur, scripts sans détail : bruit que personne ne peut corriger. */
const BRUIT =
  /^(Script error\.?|Load failed|Failed to fetch|NetworkError.*|network error|cancelled|The operation was aborted\.?|The user aborted a request\.?|ResizeObserver loop.*)$/i;
export function estBruitNavigateur(e: { name: string; message: string; stack?: string | null }): boolean {
  return (
    BRUIT.test(e.message.replace(/^Uncaught (\(in promise\) )?/, "").trim()) ||
    e.name === "AbortError" ||
    estErreurNouvelleVersion(e) ||
    /(chrome|moz|safari-web|webkit-masked-url)-?(extension)?:\/\//.test(e.stack ?? "")
  );
}

/** Contrainte et code d'une erreur PostgreSQL : noms du schéma, jamais les valeurs (le champ `detail` n'est pas lu). */
function repereBase(e: object): string {
  const { code, constraint } = e as { code?: unknown; constraint?: unknown };
  const parts = [code, constraint].filter((v): v is string => typeof v === "string" && /^\w{1,80}$/.test(v));
  return parts.length ? ` [${parts.join(" ")}]` : "";
}

type ErreurSimple = { name: string; message: string; stack?: string | null; cause?: unknown };
const nomSur = (n: unknown) => (typeof n === "string" && /^[\w$.]{1,80}$/.test(n) ? n : "Error");

function exceptions(e: ErreurSimple): Exception[] {
  const out: Exception[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur && typeof cur === "object" && "message" in cur; i++) {
    const x = cur as ErreurSimple;
    const type = nomSur(x.name);
    const frames = pileSentry(x.stack ?? undefined);
    out.push({
      type,
      value: masquerTexte(String(x.message), type) + repereBase(x),
      ...(frames.length ? { stacktrace: { frames } } : {}),
    });
    cur = x.cause;
  }
  // Sentry attend la cause la plus profonde d'abord.
  return out.reverse();
}

/** Événement complet, construit champ par champ (liste fermée : rien d'autre ne peut partir). */
export function construireEvenement(e: ErreurSimple, c: Contexte): Event {
  const app = storeAppFromUserAgent(c.userAgent);
  const ua = c.userAgent ?? "";
  const systeme = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : ua ? "Ordinateur" : undefined;
  const tags: Record<string, string | undefined> = {
    origine: c.origine,
    module: c.module && masquerTexte(c.module).slice(0, 60),
    action: c.action,
    systeme,
    appli: app?.code,
    version_appli: storeAppVersion(ua) ?? undefined,
  };
  return {
    level: "error",
    platform: c.origine === "navigateur" ? "javascript" : "node",
    transaction: c.ecran ? masquerEcran(c.ecran) : undefined,
    tags: Object.fromEntries(Object.entries(tags).filter(([, v]) => v)),
    exception: { values: exceptions(e) },
  };
}

let client: Promise<ServerRuntimeClient | null> | null = null;
/** Client Sentry chargé à la première erreur seulement (12 Mo de mémoire évités tant que tout va bien). */
function ouvrir(): Promise<ServerRuntimeClient | null> {
  return (client ??= (async () => {
    const dsn = process.env.SENTRY_DSN?.trim();
    if (!dsn) return null;
    const [{ createTransport, createStackParser }, { ServerRuntimeClient }, { CURRENT_RELEASE }] = await Promise.all([
      import("@sentry/core"),
      import("@sentry/core/server"),
      import("@/lib/releases"),
    ]);
    const c = new ServerRuntimeClient({
      dsn,
      environment: process.env.ALTAIR_ENV ?? "production",
      release: `altair@${CURRENT_RELEASE.version}`,
      integrations: [],
      stackParser: createStackParser(),
      sendClientReports: false,
      transport: (o) =>
        createTransport(o, async (r) => {
          const rep = await fetch(o.url, {
            method: "POST",
            body: r.body as BodyInit,
            headers: o.headers,
            signal: AbortSignal.timeout(10_000),
          });
          await rep.body?.cancel();
          return {
            statusCode: rep.status,
            headers: {
              "x-sentry-rate-limits": rep.headers.get("x-sentry-rate-limits"),
              "retry-after": rep.headers.get("retry-after"),
            },
          };
        }),
    });
    c.init();
    return c;
  })().catch((e) => {
    // Jamais console.error ici : le journal renvoie les erreurs à Sentry et tournerait en boucle.
    console.warn("[sentry] client indisponible :", String(e));
    return null;
  }));
}

export const sentryActif = (maintenant = Date.now()) =>
  !!process.env.SENTRY_DSN?.trim() && maintenant >= SUIVI_ERREURS_DEBUT.getTime();

function envoyer(e: ErreurSimple, c: Contexte): void {
  if (!sentryActif()) return;
  try {
    const ev = construireEvenement(e, c);
    const derniere = ev.exception!.values!.at(-1)!;
    const tete = derniere.stacktrace?.frames?.at(-1);
    const cle = `${derniere.type}|${derniere.value}|${tete?.filename}:${tete?.lineno}`;
    if (!autoriser(cle, c.origine === "navigateur" ? "navigateur" : "serveur")) return;
    void ouvrir()
      .then((s) => s?.captureEvent(ev))
      .catch(() => undefined);
  } catch (x) {
    console.warn("[sentry] erreur non transmise :", String(x));
  }
}

const enErreur = (e: unknown): ErreurSimple => (e instanceof Error ? e : { name: "Error", message: String(e) });
const dejaVues = new WeakSet<object>();
const nouvelle = (e: unknown) => {
  if (!e || typeof e !== "object") return true;
  if (dejaVues.has(e)) return false;
  dejaVues.add(e);
  return true;
};

/** Panne d'une page, d'une action ou d'une route (`onRequestError` de Next.js, src/instrumentation.ts). */
export function signalerPanneServeur(e: unknown, c: Omit<Contexte, "origine">): void {
  if (!estAttendue(e) && nouvelle(e)) envoyer(enErreur(e), { ...c, origine: "serveur" });
}

/**
 * Erreur écrite au journal par `console.error("[module] …", erreur)` (tâches de nuit, envois…). Next.js y écrit aussi les
 * pannes de page : on attend un instant pour laisser passer `signalerPanneServeur`, qui connaît l'écran.
 */
export function signalerErreurJournal(e: Error, module: string | undefined, delai = 1_000): void {
  if (!sentryActif() || estAttendue(e)) return;
  setTimeout(() => {
    if (nouvelle(e)) envoyer(e, { origine: "journal", module });
  }, delai).unref();
}

/** Erreur reçue d'un écran (navigateur ou appli des stores) par `/api/mesures`. */
export function signalerErreurNavigateur(
  e: { name: string; message: string; stack?: string | null },
  c: { ecran: string; userAgent: string | null },
): void {
  if (!estBruitNavigateur(e)) envoyer(e, { ...c, origine: "navigateur" });
}
