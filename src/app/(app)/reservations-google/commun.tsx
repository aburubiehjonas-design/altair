/** Réservations : boutons et titres communs aux blocs de la page (voir `page.tsx`). */
import type { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import type { listServices } from "@/lib/services/reservations/reservations-services";
import type { getOnlineSettings } from "@/lib/services/reservations/online-booking";

export type AVenir = Awaited<ReturnType<typeof upcomingReservations>>;
export type Services = Awaited<ReturnType<typeof listServices>>;
export type Reglages = Awaited<ReturnType<typeof getOnlineSettings>>;

export const small =
  "inline-flex h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:bg-surface-2 disabled:opacity-50 lg:h-9";
export const H2 = ({ n, children }: { n?: number; children: React.ReactNode }) => (
  <h2 className="mb-2 text-lead font-bold tracking-[-0.02em] text-fg">
    {n ? `${n}. ` : ""}
    {children}
  </h2>
);
