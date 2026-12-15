/**
 * Lecture du compte du restaurant sur le site du Club des restaurants (planning des groupes, journal des annulations,
 * fiches à valider, fiches PDF). Le Club ne publie ni API ni export (vérifié le 15/12/2026) : ALTAIR lit les mêmes pages
 * que le restaurant, avec l'identifiant que le restaurant saisit lui-même dans ALTAIR (chiffré, jamais affiché).
 *
 * Choix du porteur (carte du 15/12/2026) : pas d'e-mail, rien à changer pour le Club. Lecture seule : ALTAIR ne clique
 * jamais « OK » ni ne modifie quoi que ce soit chez le Club. Rythme : toutes les 15 minutes au plus, une session par passe.
 *
 * Tant que la structure réelle des pages n'a pas été relevée sur le compte du porteur, la lecture est refusée avec ce
 * motif (rien n'est simulé en production). Transport de démonstration : ALTAIR_CLUB_TRANSPORT=mock (tests et CI seulement).
 */
import type { ClubGroupInput } from "@/lib/groups/club";

export interface ClubCredentials { login: string; password: string }
export interface ClubReadResult { groups: ClubGroupInput[]; pdfs: { externalRef: string; name: string; bytes: Uint8Array }[] }
export interface ClubReader { read(creds: ClubCredentials): Promise<ClubReadResult> }

export class ClubReadError extends Error {}

export const CLUB_PROVIDER = "club_groupes";
/** Délai minimal entre deux lectures automatiques d'un même compte. */
export const CLUB_SYNC_MINUTES = 15;

export const clubMock = (env: NodeJS.ProcessEnv = process.env) => env.ALTAIR_CLUB_TRANSPORT === "mock" && env.NODE_ENV !== "production";

/** Motif pour lequel la lecture ne peut pas encore se faire, ou null si elle est possible. */
export function clubUnavailableReason(env: NodeJS.ProcessEnv = process.env): string | null {
  if (clubMock(env)) return null;
  return "La lecture du site du Club est en cours de branchement : la structure de ses pages doit d'abord être relevée sur votre compte.";
}

/** Exemple fictif pour les tests et la CI (aucune donnée réelle du Club). */
const MOCK: ClubReadResult = {
  groups: [
    { externalRef: "DEMO-1", day: "2027-01-19", time: "12:00", service: "dejeuner", state: "confirmee", toValidate: true, pax: 37, freePax: 1, agency: "Voyages Exemple", groupName: "Groupe Bêta",
      menuTitle: "Menu exemple", menu: "Entrée · Plat · Dessert", pricePerPax: "30.00", totalTtc: "1080.00", sourceUpdatedOn: "2026-12-15" },
    { externalRef: "DEMO-2", day: "2027-04-28", time: "12:30", service: "dejeuner", state: "option", pax: 30, agency: "Cars Fictifs", groupName: "Club Gamma" },
  ],
  pdfs: [],
};

export function clubReader(env: NodeJS.ProcessEnv = process.env): ClubReader {
  if (clubMock(env)) return { read: async () => structuredClone(MOCK) };
  return { read: async () => { throw new ClubReadError(clubUnavailableReason(env) ?? "Lecture impossible."); } };
}
