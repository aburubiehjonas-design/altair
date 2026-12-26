/** Navigo et transports : types, dates et montants communs aux blocs de la page (voir `page.tsx`). */
import type { transportBoard } from "@/lib/services/team/transport";

export type Mois = Awaited<ReturnType<typeof transportBoard>>;
/** Adresse de la page avec un réglage changé ; `null` le retire. */
export type Adresse = (extra: Record<string, string | null>) => string;

export const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const euros = (v: string | null) =>
  v === null ? "—" : `${v.replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ")} €`;
export const btn = "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-xs font-semibold";
