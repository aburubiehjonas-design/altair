import { readStored, writeStored } from "@/lib/react/use-stored";
import { CLOCK_KIND_LABEL, type ClockKind } from "@/lib/team/clock";
import { SessionPerdue, demanderJson } from "@/lib/web/demande-json";
import type { PositionTelephone } from "@/lib/web/position";

export const ROUTE_POINTAGE = "/moi/pointer/envoi";
/** Réponse de la route à une file de pointages gardés. */
export type EnvoiGarde = { done: string[]; rejected: { id: string; message: string }[] };
/** Envoi des pointages gardés : plus long qu'un pointage, il porte plusieurs signatures. */
const FLUSH_WAIT_MS = 30_000;

/**
 * Audit performance PERF-17 (v0.643) : sans réseau, le pointage (heure du téléphone, position, signature) est gardé sur
 * le téléphone puis envoyé au retour du réseau ; ALTAIR l'enregistre « à valider » par le responsable.
 */
export type Kept = {
  id: string;
  /** Société ouverte au moment du geste. Absente des pointages gardés avant le tour 55. */
  societe?: string;
  establishmentId: string;
  kind: ClockKind;
  at: string;
  position: PositionTelephone | null;
  signature: string;
};
/** Refus d'un pointage gardé : il est sorti de la file, la personne doit le lire avant qu'il disparaisse. */
export type Refus = { id: string; text: string };

/** Une file par compte (v0.866) : sur un téléphone partagé, le pointage gardé de l'un ne part jamais au nom d'un autre. */
const LEGACY = "altair.pointage.telephone.hors-ligne";
export const keptKey = (userId: string) => `${LEGACY}.${userId}`;
export const refusKey = (userId: string) => `${keptKey(userId)}:refus`;

const liste = <T>(key: string): T[] => {
  try {
    const v = JSON.parse(readStored(key) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
};
export const readKept = (userId: string) => liste<Kept>(keptKey(userId));
export const readRefus = (userId: string) => liste<Refus>(refusKey(userId));

/**
 * Pointages gardés pour la société ouverte. Une personne employée par deux sociétés a une seule file : envoyé depuis l'autre
 * société, son pointage était refusé (« aucune fiche salarié ») et perdu.
 */
export const pourSociete = (list: Kept[], orgId: string) => list.filter((x) => !x.societe || x.societe === orgId);

export const heure = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" })
    .replace(":", " h ");
const jour = (iso: string) =>
  `du ${new Date(iso).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" })}`;

/** Garde un pointage. Faux si la mémoire du téléphone est pleine ou refusée (navigation privée). */
export function garder(userId: string, punch: Omit<Kept, "id">): boolean {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  writeStored(keptKey(userId), JSON.stringify([...readKept(userId), { id, ...punch }]));
  return readKept(userId).some((x) => x.id === id);
}

/** Pointages gardés avant la v0.866 (file commune au téléphone) : repris une fois. */
export function reprendreAncienne(userId: string): void {
  const old = liste<Kept>(LEGACY);
  if (old.length) writeStored(keptKey(userId), JSON.stringify([...old, ...readKept(userId)]));
  if (readStored(LEGACY) !== null) writeStored(LEGACY, null);
}

/** Même durée que les signatures de pointage sur le serveur. */
const GARDE_MS = 31 * 86_400_000;
/**
 * Téléphone prêté, compte supprimé (tour 257) : le pointage jamais envoyé d'une autre personne restait sans fin sur le
 * téléphone, avec sa signature et sa position. Passé 31 jours, il s'efface (ALTAIR le refuse au bout de 24 heures).
 */
export function oublierAnciens(userId: string, now = Date.now()): void {
  let keys: string[];
  try {
    keys = Object.keys(localStorage);
  } catch {
    return; // stockage refusé : rien n'y est gardé
  }
  for (const key of keys) {
    if (!key.startsWith(`${LEGACY}.`) || key.endsWith(":refus") || key === keptKey(userId)) continue;
    const all = liste<Kept>(key);
    const recent = all.filter((x) => now - Date.parse(x.at) <= GARDE_MS);
    if (recent.length < all.length) writeStored(key, recent.length ? JSON.stringify(recent) : null);
  }
}

export type Envoi = { envoyes: number; refuses: number; deconnecte: boolean };
const RIEN: Envoi = { envoyes: 0, refuses: 0, deconnecte: false };
let enCours: Promise<Envoi> | null = null;

/** Envoie les pointages gardés. Minuterie, retour du réseau et changement de page peuvent tomber ensemble : un seul envoi à la fois. */
export function envoyerGardes(userId: string, orgId: string): Promise<Envoi> {
  if (enCours) return enCours;
  const list = pourSociete(readKept(userId), orgId).slice(0, 20);
  if (!list.length || !navigator.onLine) return Promise.resolve(RIEN);
  const run = async (): Promise<Envoi> => {
    try {
      const r = await demanderJson<EnvoiGarde>(
        ROUTE_POINTAGE,
        { demande: "file", userId, items: list, maintenant: new Date().toISOString() },
        FLUSH_WAIT_MS,
      );
      const gone = new Set([...r.done, ...r.rejected.map((x) => x.id)]);
      // Notés avant de vider la file. À part du message du pointage en cours, qui s'efface ou se remplace (AP-102).
      if (r.rejected.length) {
        const added = r.rejected.map((x) => {
          const k = list.find((y) => y.id === x.id);
          return {
            id: x.id,
            text: `${k ? `« ${CLOCK_KIND_LABEL[k.kind]} » ${jour(k.at)} à ${heure(k.at)} : ` : ""}${x.message}`,
          };
        });
        const before = readRefus(userId).filter((x) => !added.some((y) => y.id === x.id));
        writeStored(refusKey(userId), JSON.stringify([...before, ...added].slice(-20)));
      }
      writeStored(keptKey(userId), JSON.stringify(readKept(userId).filter((x) => !gone.has(x.id))));
      return { envoyes: r.done.length, refuses: r.rejected.length, deconnecte: false };
    } catch (e) {
      // Toujours sans réseau : on réessaiera. Session expirée : il faut se reconnecter, le pointage attend.
      return { ...RIEN, deconnecte: e instanceof SessionPerdue };
    } finally {
      enCours = null;
    }
  };
  enCours = run();
  return enCours;
}

/** Essaie tout de suite, au retour du réseau, au retour dans l'appli, puis chaque minute. Rend l'arrêt. */
export function surveillerEnvoi(go: () => void): () => void {
  const visible = () => {
    if (document.visibilityState === "visible") go();
  };
  go();
  window.addEventListener("online", go);
  document.addEventListener("visibilitychange", visible);
  // Wi-Fi affiché mais sans internet : le téléphone n'annonce aucun retour du réseau, on réessaie donc chaque minute.
  const retry = setInterval(go, 60_000);
  return () => {
    window.removeEventListener("online", go);
    document.removeEventListener("visibilitychange", visible);
    clearInterval(retry);
  };
}

export const ENVOYE = "Pointage gardé hors ligne envoyé : à valider par votre responsable.";
