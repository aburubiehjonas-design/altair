/** Fiche client : date, bouton et types communs aux blocs de la page (voir `page.tsx`). */
import { dateFr } from "@/lib/format/premier-du-mois";
import type { getCustomer } from "@/lib/services/reservations/customers";

export type Fiche = Awaited<ReturnType<typeof getCustomer>>;
export type Client = Fiche["customer"];
export const fmt = (iso: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) =>
  dateFr({ timeZone: "UTC", ...o }).format(new Date(`${iso}T12:00:00Z`));
export const btn =
  "inline-flex h-12 items-center justify-center rounded-btn px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";
