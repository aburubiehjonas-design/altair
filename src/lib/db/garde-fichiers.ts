/**
 * Garde-fou sur les fichiers enregistrés dans la base (audit 360° chantier 13, tour 18). Photos, PDF et signatures sont
 * dans PostgreSQL : un disque plein arrêterait tous les restaurants d'un coup.
 *
 * 1. Un restaurant enregistre au plus `MAX_PAR_JOUR` de fichiers par 24 heures et par processus du serveur, très au-dessus
 *    d'une reprise complète (une année de factures ou les dossiers de toute l'équipe).
 * 2. Quand il reste moins de `RESERVE_DISQUE` libre, les nouveaux fichiers sont refusés à tous et le reste continue :
 *    pointages sans photo, commandes, relevés, paie.
 *
 * Appliqué par la colonne `bytea` elle-même : un nouveau service est couvert sans rien écrire. Les tâches du serveur (sans
 * restaurant lié : chiffrement, archives, purge) ne sont jamais arrêtées.
 */
import { statfsSync } from "node:fs";
import { DomainError } from "../errors";
import { surFichierEcrit } from "./schema/colonnes";
import { currentTenant } from "./tenant";

const MO = 1024 * 1024;
export const MAX_PAR_JOUR = 2048 * MO;
export const RESERVE_DISQUE = 3072 * MO;
const JOUR = 86_400_000;
const RELIRE_DISQUE = 30_000;

export class FichiersEnTropError extends DomainError {}

export function creerGarde(o: {
  maintenant: () => number;
  /** Octets libres sur le disque ; null : non mesuré (jamais un refus). */
  libre: () => number | null;
}) {
  const comptes = new Map<string, { debut: number; octets: number }>();
  let disque: { lu: number; libre: number | null } | null = null;
  return (org: string | null, octets: number): void => {
    if (!org || !octets) return;
    const t = o.maintenant();
    if (!disque || t - disque.lu >= RELIRE_DISQUE) disque = { lu: t, libre: o.libre() };
    if (disque.libre !== null && disque.libre < RESERVE_DISQUE)
      throw new FichiersEnTropError(
        "Le serveur manque de place : les photos et les fichiers sont refusés pour le moment. Le reste d'ALTAIR fonctionne.",
      );
    let c = comptes.get(org);
    if (!c || t - c.debut >= JOUR) {
      for (const [k, v] of comptes) if (t - v.debut >= JOUR) comptes.delete(k);
      comptes.set(org, (c = { debut: t, octets: 0 }));
    }
    if (c.octets + octets > MAX_PAR_JOUR)
      throw new FichiersEnTropError(
        "Votre restaurant a enregistré trop de fichiers en une journée. Réessayez demain, ou écrivez-nous depuis l'aide.",
      );
    c.octets += octets;
  };
}

/** Place libre du serveur : lue en production seulement (un poste de développement presque plein ne bloque rien). */
function placeLibre(): number | null {
  if (process.env.NODE_ENV !== "production") return null;
  try {
    const s = statfsSync("/");
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

/** Branché une fois par processus, à la création du pool. */
export function poserGardeFichiers(): void {
  const garde = creerGarde({ maintenant: Date.now, libre: placeLibre });
  surFichierEcrit((octets) => garde(currentTenant(), octets));
}
