/**
 * Connecteurs de lecture des réservations des plateformes (TheFork, OpenTable, Réserver avec Google).
 *
 * État au 30/11/2026 : « API non confirmée » pour les trois (registre des intégrations). Aucun appel n'est fait vers une
 * plateforme et aucun format d'API n'est supposé. Un connecteur réel s'écrira ici, derrière la même interface, le jour où le
 * restaurant (ou ALTAIR) obtient l'accès partenaire, documentation officielle relue et datée dans le registre.
 *
 * Transport simulé (ALTAIR_BOOKING_PARTNERS_TRANSPORT=mock) pour les tests et la démonstration uniquement : il renvoie des
 * réservations fictives clairement marquées, jamais présentées comme venant d'une vraie plateforme en production.
 */
import { deNom } from "@/lib/format/lieu";
import { addDays } from "@/lib/reservations/rules";
import type { BookingPartner, PartnerBookingInput } from "@/lib/reservations/partners";

export interface BookingPartnerAdapter {
  partner: BookingPartner;
  /** Réservations créées ou modifiées chez la plateforme (fenêtre de lecture laissée au connecteur). */
  fetchBookings(opts: { today: string }): Promise<PartnerBookingInput[]>;
}

export const partnersMock = (env: Record<string, string | undefined> = process.env) =>
  env.ALTAIR_BOOKING_PARTNERS_TRANSPORT === "mock";

/** Pourquoi une plateforme ne peut pas encore être reliée (null si elle peut l'être). */
export function partnerUnavailableReason(
  partner: BookingPartner,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (partnersMock(env)) return null;
  const who =
    partner === "thefork"
      ? "TheFork"
      : partner === "opentable"
        ? "OpenTable"
        : "Google (programme « Réserver avec Google »)";
  return `API non confirmée : l'accès partenaire ${deNom(who)} n'a pas encore été obtenu ni vérifié. Aucune connexion n'est simulée.`;
}

/** Réservations fictives et stables (mêmes références à chaque lecture) : sert aux tests et au parcours de démonstration. */
export function mockBookings(partner: BookingPartner, today: string): PartnerBookingInput[] {
  const d = (n: number) => addDays(today, n);
  const P = partner === "thefork" ? "TF" : partner === "opentable" ? "OT" : "GG";
  const base = [
    {
      externalRef: `${P}-DEMO-1`,
      state: "confirmee" as const,
      day: d(2),
      time: "20:00",
      covers: 4,
      name: "Lefèvre",
      firstName: "Claire",
      phone: null,
      email: `claire.${P.toLowerCase()}@example.com`,
      request: "Anniversaire",
    },
    {
      externalRef: `${P}-DEMO-2`,
      state: "confirmee" as const,
      day: d(3),
      time: "12:30",
      covers: 2,
      name: "Moreau",
      firstName: null,
      phone: null,
      email: null,
      request: null,
    },
    {
      externalRef: `${P}-DEMO-3`,
      state: "annulee" as const,
      day: d(2),
      time: "19:30",
      covers: 3,
      name: "Garnier",
      firstName: null,
      phone: null,
      email: null,
      request: null,
    },
  ];
  return base.map((b) => ({ partner, ...b }));
}

export function partnerAdapter(
  partner: BookingPartner,
  env: Record<string, string | undefined> = process.env,
): BookingPartnerAdapter | null {
  if (!partnersMock(env)) return null;
  return { partner, fetchBookings: async ({ today }) => mockBookings(partner, today) };
}
