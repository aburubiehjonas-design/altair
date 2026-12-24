/**
 * Réservations des plateformes (TheFork, OpenTable, Réserver avec Google) : format commun ALTAIR et règles de rapprochement.
 *
 * Aucun format d'API de ces plateformes n'a été vérifié (INTEGRATION_REGISTRY.md, « API non confirmée ») : ce module définit
 * le format pivot dans lequel tout connecteur (le jour où l'accès partenaire existe) ou le fichier de secours doit traduire
 * une réservation. Il ne suppose rien sur les champs réels des plateformes.
 */
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";

export const BOOKING_PARTNERS = [
  { code: "thefork", label: "TheFork", provider: "thefork" },
  { code: "opentable", label: "OpenTable", provider: "opentable" },
  { code: "google", label: "Réserver avec Google", provider: "google_reserve" },
] as const;
export type BookingPartner = (typeof BOOKING_PARTNERS)[number]["code"];
export const isBookingPartner = (v: unknown): v is BookingPartner => BOOKING_PARTNERS.some((p) => p.code === v);
export const partnerLabel = (p: string) => BOOKING_PARTNERS.find((x) => x.code === p)?.label ?? p;
/** Code du registre des intégrations (src/lib/integrations/registry.ts) pour une plateforme. */
export const partnerProvider = (p: BookingPartner) => BOOKING_PARTNERS.find((x) => x.code === p)!.provider;

/** État d'une réservation côté plateforme, traduit dans le vocabulaire ALTAIR. */
export const PARTNER_STATES = ["confirmee", "en_attente", "annulee", "no_show"] as const;

const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date illisible (attendu par exemple 31/12/2026)")
  .refine(isCalendarDay, "Date illisible (attendu par exemple 31/12/2026)")
  .refine(
    (v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
    "Date inexistante",
  );
const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

/** Réservation d'une plateforme au format pivot ALTAIR. */
export const partnerBookingSchema = z.object({
  partner: z.enum(BOOKING_PARTNERS.map((p) => p.code) as [BookingPartner, ...BookingPartner[]]),
  /** Référence de la réservation chez la plateforme : clé du rapprochement (jamais deux réservations ALTAIR pour une même référence). */
  externalRef: z
    .string()
    .trim()
    .min(1, "Référence obligatoire")
    .max(120)
    .regex(/^[\w.:/#-]+$/, "Référence : lettres, chiffres et . : / # - _ seulement"),
  state: z.enum(PARTNER_STATES),
  day: isoDay,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure HH:MM attendue"),
  covers: z.coerce.number().int().min(1, "Au moins 1 couvert").max(500, "500 couverts au plus"),
  name: z.string().trim().min(1, "Nom du client obligatoire").max(80),
  firstName: opt(60),
  phone: opt(30),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  request: opt(500),
});
export type PartnerBooking = z.output<typeof partnerBookingSchema>;
export type PartnerBookingInput = z.input<typeof partnerBookingSchema>;

/** Réservation ALTAIR déjà rapprochée d'une référence de plateforme. */
export interface LinkedReservation {
  id: string;
  status: string;
  day: string;
  time: string;
  covers: number;
}

export type PartnerAction =
  | { kind: "create" }
  | { kind: "update" }
  | { kind: "cancel" }
  | { kind: "no_show" }
  | { kind: "reopen" }
  | { kind: "unchanged" }
  | { kind: "skip"; reason: string };

/**
 * Ce qu'il faut faire d'une réservation reçue d'une plateforme, selon ce qu'ALTAIR en connaît déjà.
 * La plateforme fait foi pour la date, l'heure, les couverts et l'annulation ; ALTAIR garde la main sur le service en salle
 * (une table arrivée ou partie n'est jamais modifiée par une plateforme).
 */
export function planPartnerAction(
  existing: LinkedReservation | null,
  b: Pick<PartnerBooking, "state" | "day" | "time" | "covers">,
): PartnerAction {
  if (!existing) {
    if (b.state === "annulee" || b.state === "no_show")
      return { kind: "skip", reason: "annulée chez la plateforme avant tout import" };
    return { kind: "create" };
  }
  const inRoom = existing.status === "arrivee" || existing.status === "terminee";
  if (b.state === "annulee") {
    if (existing.status === "annulee") return { kind: "unchanged" };
    if (inRoom)
      return { kind: "skip", reason: "annulée chez la plateforme mais le client est déjà arrivé dans ALTAIR" };
    return { kind: "cancel" };
  }
  if (b.state === "no_show") {
    if (existing.status === "no_show") return { kind: "unchanged" };
    if (existing.status === "confirmee" || existing.status === "en_attente") return { kind: "no_show" };
    return { kind: "skip", reason: `marquée non venue chez la plateforme, « ${existing.status} » dans ALTAIR` };
  }
  if (existing.status === "annulee" || existing.status === "no_show") return { kind: "reopen" };
  if (inRoom) return { kind: "unchanged" };
  if (existing.day !== b.day || existing.time !== b.time || existing.covers !== b.covers) return { kind: "update" };
  return { kind: "unchanged" };
}
