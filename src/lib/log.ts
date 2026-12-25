import { format } from "node:util";
import { DomainError, isMalformedId, type DomainErrorCode } from "./errors";

/**
 * Journal du serveur (audit du code C-14) : une ligne JSON par événement en production
 * (`{"t":…,"level":…,"scope":…,"msg":…,"err":…}`), lisible par `docker logs` et par tout outil de journaux.
 * Le code garde la convention `console.error("[module] message", erreur)` : au démarrage, la console du
 * serveur est branchée sur ce format (`installStructuredConsole`, appelé par src/instrumentation.ts).
 */
export type LogLevel = "error" | "warn" | "info";

const MAX_LINE = 8_000;

/**
 * Requête refusée par la base : Drizzle écrit les valeurs envoyées (« params: … ») dans le message. Elles portent des noms,
 * des adresses ou des montants : jamais dans le journal (audit 360°, C13-028).
 */
const sansValeurs = (texte: string) => texte.replace(/(Failed query:[\s\S]*?\n\s*params:)[\s\S]*$/, "$1 <masqués>");

/** Borné : une expression sur un texte très long ne doit pas occuper le serveur ; la ligne est coupée plus bas de toute façon. */
const MAX_TEXTE = 20_000;

/**
 * Texte écrit au journal sans ce qui désigne une personne ou ouvre un lien (audit 360°, C13-053) : une boîte d'envoi répète
 * l'adresse du destinataire refusé, une lecture JSON cite le début du texte reçu, une adresse de page porte sa clé.
 */
const sansPersonne = (texte: string) =>
  sansValeurs(texte.slice(0, MAX_TEXTE))
    .replace(/[^\s@"'<>(),;:=]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi, "<e-mail>")
    .replace(/([?&#](?:jeton|token|code|cle|key|state)=)[^&#\s"'<>]+/gi, "$1<masqué>")
    .replace(/(Unexpected [^\n]{1,60}?, )[\s\S]*( is not valid JSON)/, "$1<texte>$2");

/** Ce qui aide à corriger une requête refusée : code et noms du schéma, jamais les valeurs (`detail`, message). */
function repereBase(cause: unknown): string | undefined {
  if (!cause || typeof cause !== "object") return undefined;
  const c = cause as Record<string, unknown>;
  const parts = [c.code, c.table, c.column, c.constraint].filter(
    (v): v is string => typeof v === "string" && /^\w{1,80}$/.test(v),
  );
  return parts.length ? parts.join(" ") : undefined;
}

function describeError(e: Error): { name: string; message: string; db?: string; stack?: string } {
  const stack = e.stack
    ?.split("\n")
    .map((l) => l.trim())
    // Les lignes d'appel seulement : un message sur plusieurs lignes est répété en tête de la pile.
    .filter((l) => l.startsWith("at "))
    .slice(0, 5)
    .join(" | ");
  const db = repereBase(e.cause);
  return { name: e.name, message: sansPersonne(e.message), ...(db ? { db } : {}), ...(stack ? { stack } : {}) };
}

/** Ligne JSON d'un événement ; `[module]` en tête du premier texte devient le champ `scope`. */
export function formatLogLine(level: LogLevel, args: unknown[], now: Date = new Date()): string {
  const rest = [...args];
  let scope: string | undefined;
  if (typeof rest[0] === "string") {
    const m = /^\[([^\]]{1,60})\]\s*/.exec(rest[0]);
    if (m) {
      scope = m[1];
      rest[0] = rest[0].slice(m[0].length);
    }
  }
  const errors = rest.filter((a): a is Error => a instanceof Error);
  const others = rest.filter((a) => !(a instanceof Error));
  const line: Record<string, unknown> = {
    t: now.toISOString(),
    level,
    ...(scope ? { scope } : {}),
    msg: sansPersonne(format(...others).trim()),
  };
  if (errors.length) line.err = errors.length === 1 ? describeError(errors[0]!) : errors.map(describeError);
  const json = JSON.stringify(line);
  return json.length <= MAX_LINE
    ? json
    : JSON.stringify({ ...line, msg: String(line.msg).slice(0, 2_000), err: undefined, cut: true });
}

let installed = false;

const DOMAIN_CODES = ["refus", "introuvable", "mois_clos"] as const satisfies readonly DomainErrorCode[];

/**
 * Erreur qui n'est pas une panne du serveur (tour 7 du chantier sécurité, v0.883) : refus métier (`DomainError`),
 * saisie refusée par zod, identifiant mal formé (PostgreSQL 22P02), ou redirection et « page introuvable » de Next
 * attrapées par erreur. Elle reste au journal, en avertissement, sans alerte Sentry.
 */
export function attendue(e: unknown): boolean {
  if (e instanceof DomainError || isMalformedId(e)) return true;
  if (!(e instanceof Error)) return false;
  // Même refus venu d'un autre morceau compilé (la classe y est une copie, `instanceof` échoue) : reconnu par son code.
  const code = (e as { code?: unknown }).code;
  if (typeof code === "string" && (DOMAIN_CODES as readonly string[]).includes(code)) return true;
  if (e.name === "ZodError") return true;
  const digest = (e as { digest?: unknown }).digest;
  return typeof digest === "string" && (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR"));
}

/** Erreur d'une ligne `console.error("[module] …", erreur)` : la première erreur et le module, pour le suivi des erreurs. */
export function erreurDuJournal(args: unknown[]): { erreur: Error; module?: string } | null {
  const erreur = args.find((a): a is Error => a instanceof Error);
  if (!erreur) return null;
  const scope = typeof args[0] === "string" ? /^\[([^\]]{1,60})\]/.exec(args[0])?.[1] : undefined;
  return { erreur, module: scope };
}

/**
 * Branche console.error / warn / info / log du serveur sur le format JSON (une seule fois, production).
 * `surErreur` reçoit chaque erreur écrite par `console.error` (suivi Sentry, src/lib/monitoring/sentry.ts).
 */
export function installStructuredConsole(surErreur?: (erreur: Error, module?: string) => void): void {
  if (installed) return;
  installed = true;
  const write =
    (level: LogLevel, stream: NodeJS.WriteStream) =>
    (...args: unknown[]) => {
      stream.write(formatLogLine(level, args) + "\n");
    };
  const ecrireErreur = write("error", process.stderr);
  const ecrireAvertissement = write("warn", process.stderr);
  console.error = (...args: unknown[]) => {
    // Identifiant mal formé (K-864) : toujours une donnée reçue (envoi fabriqué, lien abîmé), jamais une panne du serveur.
    // Gardé au journal comme avertissement, sans alerte Sentry.
    if (args.some((a) => attendue(a))) return ecrireAvertissement(...args);
    ecrireErreur(...args);
    const e = surErreur && erreurDuJournal(args);
    if (e) surErreur(e.erreur, e.module);
  };
  console.warn = write("warn", process.stderr);
  console.info = write("info", process.stdout);
  console.log = write("info", process.stdout);
}
