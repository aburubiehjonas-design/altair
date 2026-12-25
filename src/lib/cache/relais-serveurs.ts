/**
 * Messages entre copies de l'application, y compris sur d'autres serveurs (audit 360° du 25/12/2026, K-899).
 *
 * Sur une machine, le processus parent relaie (scripts/cluster-server.cjs). Entre deux machines il n'y a que la base en
 * commun : ALTAIR_PLUSIEURS_SERVEURS=on fait passer les mêmes messages par LISTEN / NOTIFY de PostgreSQL. Sans ce réglage,
 * rien ne change et aucune connexion de plus n'est ouverte. Les messages ne portent ni donnée de client ni secret.
 */
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { pool } from "@/lib/db/pool";

type Recepteur = { message: (m: unknown) => unknown; rattrapage?: () => void };
type Etat = { moi: string; recepteurs: Map<string, Recepteur>; client: Client | null; demarre: boolean };
// Partagé par les copies de ce module que Next.js compile dans des paquets différents (même raison que db/tenant.ts).
const CLE = Symbol.for("altair.relais-serveurs");
const etat: Etat = ((globalThis as unknown as Record<symbol, Etat | undefined>)[CLE] ??= {
  moi: randomUUID(),
  recepteurs: new Map<string, Recepteur>(),
  client: null,
  demarre: false,
});
const CANAL = "altair_relais";
const RECONNEXION_MS = 5000;

export const plusieursServeurs = (env: Record<string, string | undefined> = process.env) =>
  env.ALTAIR_PLUSIEURS_SERVEURS?.trim().toLowerCase() === "on";

/** Vrai si cette copie entend les autres serveurs. */
export const etatRelais = () => etat.client !== null;

/**
 * Reçoit les messages des autres copies. `rattrapage` est appelé quand l'écoute reprend après une coupure : des messages
 * ont pu passer entre-temps, tout ce qui en dépend est à oublier.
 */
export function ecouterCopies(nom: string, recepteur: Recepteur): void {
  const deja = etat.recepteurs.has(nom);
  etat.recepteurs.set(nom, recepteur);
  if (!deja && typeof process.send === "function")
    process.on("message", (m) => void etat.recepteurs.get(nom)?.message(m));
}

/** Prévient les autres copies : par le processus parent sur cette machine, par la base sur les autres. Jamais bloquant. */
export function prevenirCopies(message: Record<string, unknown>): void {
  if (typeof process.send === "function") process.send(message, undefined, {}, () => undefined);
  if (!plusieursServeurs()) return;
  pool
    .query("SELECT pg_notify($1, $2)", [CANAL, JSON.stringify({ de: etat.moi, message })])
    .catch((e: unknown) => console.warn("[relais] message non transmis aux autres serveurs", e));
}

async function ecouter(reprise: boolean): Promise<void> {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
  });
  let perdu = false;
  const recommencer = () => {
    if (perdu) return;
    perdu = true;
    if (etat.client === client) etat.client = null;
    void client.end().catch(() => undefined);
    if (etat.demarre) setTimeout(() => void ecouter(true), RECONNEXION_MS).unref();
  };
  client.on("error", recommencer);
  client.on("end", recommencer);
  client.on("notification", (n) => {
    try {
      const recu = JSON.parse(n.payload ?? "") as { de?: string; message?: unknown };
      if (recu.de !== etat.moi) for (const r of etat.recepteurs.values()) r.message(recu.message);
    } catch {
      // Message illisible : ignoré, il ne vient pas de cette version d'ALTAIR.
    }
  });
  try {
    await client.connect();
    await client.query(`LISTEN ${CANAL}`);
    if (!etat.demarre) return void (await client.end());
    etat.client = client;
    if (reprise) for (const r of etat.recepteurs.values()) r.rattrapage?.();
  } catch {
    recommencer();
  }
}

/** Au démarrage du serveur (instrumentation.ts) : une connexion à part, hors du pool des pages. */
export async function demarrerRelais(): Promise<void> {
  if (etat.demarre || !plusieursServeurs()) return;
  etat.demarre = true;
  await ecouter(false);
}

export async function arreterRelais(): Promise<void> {
  etat.demarre = false;
  await etat.client?.end().catch(() => undefined);
}
