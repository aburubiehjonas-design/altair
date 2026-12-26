/** Liste des membres de l'Admin › Abonnements (C14-164) : recherche, filtres et pages. Fonctions pures. */
import type { BillingState } from "@/lib/billing/state";
import { trouve } from "@/lib/format/sans-accent";

export const MEMBERS_PER_PAGE = 25;

type Row = {
  name: string;
  state: Pick<BillingState, "kind">;
  live: readonly { place: string }[];
  owedTtc: number;
  alert: string | null;
};

const FILTERS = [
  { key: "tous", label: "Tous", keep: () => true },
  { key: "a-verifier", label: "À vérifier", keep: (m: Row) => !!m.alert },
  { key: "doivent", label: "Doivent un virement", keep: (m: Row) => m.owedTtc > 0 },
  { key: "abonnes", label: "Abonnés", keep: (m: Row) => m.live.length > 0 },
  { key: "gratuits", label: "Période gratuite", keep: (m: Row) => m.state.kind === "gratuit" },
  { key: "fermes", label: "Accès fermé", keep: (m: Row) => m.state.kind === "coupe" },
] as const;
export type MemberFilter = (typeof FILTERS)[number]["key"];

export const parseMemberFilter = (v: string | undefined): MemberFilter =>
  FILTERS.find((f) => f.key === v)?.key ?? "tous";

const searched = <T extends Row>(rows: readonly T[], q: string) =>
  q ? rows.filter((m) => [m.name, ...m.live.map((s) => s.place)].some((v) => trouve(v, q))) : rows;
const keep = (key: MemberFilter) => FILTERS.find((f) => f.key === key)!.keep;

/** Pastilles avec leur nombre : celles qui ne retiennent personne ne s'affichent pas, sauf « Tous » et celle choisie. */
export const memberFilters = (rows: readonly Row[], q: string, active: MemberFilter) => {
  const found = searched(rows, q);
  return FILTERS.map((f) => ({ key: f.key, label: f.label, count: found.filter(f.keep).length })).filter(
    (f) => f.count > 0 || f.key === "tous" || f.key === active,
  );
};

export function membersShown<T extends Row>(
  rows: readonly T[],
  { q, filter, page }: { q: string; filter: MemberFilter; page: number },
) {
  const found = searched(rows, q).filter(keep(filter));
  const pages = Math.max(1, Math.ceil(found.length / MEMBERS_PER_PAGE));
  const shown = Math.min(pages, Math.max(1, page));
  return {
    rows: found.slice((shown - 1) * MEMBERS_PER_PAGE, shown * MEMBERS_PER_PAGE),
    total: found.length,
    page: shown,
    pages,
  };
}
