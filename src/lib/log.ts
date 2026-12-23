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

function describeError(e: Error): { name: string; message: string; stack?: string } {
  const stack = e.stack
    ?.split("\n")
    .slice(1, 6)
    .map((l) => l.trim())
    .join(" | ");
  return { name: e.name, message: e.message, ...(stack ? { stack } : {}) };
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
    msg: format(...others).trim(),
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
