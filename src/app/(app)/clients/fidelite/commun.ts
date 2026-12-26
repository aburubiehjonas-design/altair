/** Programme de fidélité : types, bouton et date communs aux blocs de la page (voir `page.tsx`). */
import type { pickMembers } from "@/lib/loyalty/members";
import type { loyaltyOverview } from "@/lib/services/marketing/loyalty";
import { dateFr } from "@/lib/format/premier-du-mois";

export type Vue = Awaited<ReturnType<typeof loyaltyOverview>>;
export type Programme = NonNullable<Vue["program"]>;
/** Page de membres affichée. */
export type Membres = ReturnType<typeof pickMembers<Vue["members"][number]>>;

export const btn =
  "inline-flex h-12 items-center justify-center rounded-btn px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";
export const fmt = (iso: string) =>
  dateFr({ timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));
