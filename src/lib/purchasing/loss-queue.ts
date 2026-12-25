// Pertes déclarées sans réseau (chambre froide, cave) : gardées sur l'appareil, envoyées une par une au retour du réseau.
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";
import { ENVOI_GARDE_MS } from "@/lib/web/envoi-garde";

export const LOSS_QUEUE_KEY = "altair.pertes.envoi";
const MAX = 100;

export interface KeptLoss {
  /** Clé d'envoi (`CLE_ENVOI`) : la même perte envoyée deux fois n'est enregistrée qu'une fois. */
  key: string;
  /** « Beurre doux · 2 kg », montré tant qu'elle attend. */
  label: string;
  fields: [string, string][];
  /** Compte qui l'a déclarée ; absent des pertes gardées avant le tour 35 du chantier 13. */
  account?: string;
  /** Refus du serveur : la perte attend un choix de la personne. */
  refused?: string;
  /** Heure du premier envoi resté sans réponse : le serveur l'a peut-être enregistrée. */
  triedAt?: number;
}

const isEntry = (x: unknown): x is KeptLoss => {
  const v = x as KeptLoss | null;
  return (
    !!v &&
    typeof v.key === "string" &&
    typeof v.label === "string" &&
    Array.isArray(v.fields) &&
    v.fields.every((f) => Array.isArray(f) && typeof f[0] === "string" && typeof f[1] === "string")
  );
};

export function parseLosses(raw: string | null): KeptLoss[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(isEntry) : [];
  } catch {
    return [];
  }
}

/** File avec cette perte en plus, ou `null` si elle est pleine (la saisie reste alors à l'écran). */
export function addLoss(raw: string | null, loss: KeptLoss): string | null {
  const list = parseLosses(raw).filter((x) => x.key !== loss.key);
  return list.length >= MAX ? null : JSON.stringify([...list, loss]);
}

export function changeLoss(raw: string | null, key: string, patch: Partial<KeptLoss> | null): string | null {
  const list = parseLosses(raw).flatMap((x) => (x.key !== key ? [x] : patch ? [{ ...x, ...patch }] : []));
  return list.length ? JSON.stringify(list) : null;
}

/**
 * Envoi resté sans réponse trop longtemps : le serveur ne garde plus la clé et compterait la perte une seconde fois. La
 * personne vérifie la liste avant de renvoyer.
 */
export const isDoubtful = (x: KeptLoss, now: number): boolean =>
  x.triedAt !== undefined && now - x.triedAt > ENVOI_GARDE_MS - 60_000;

export function lossForm(x: KeptLoss): FormData {
  const f = new FormData();
  for (const [k, v] of x.fields) f.append(k, v);
  f.set(CLE_ENVOI, x.key);
  return f;
}
