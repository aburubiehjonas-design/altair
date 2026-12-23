import { repeatKey } from "@/lib/social/insights";

export const MEMBERS_PER_PAGE = 20;

type Member = { firstName: string | null; lastName: string | null; state: { available: number } };

/** Membres affichés : recherche sans accents ni majuscules (tous les mots), récompense à offrir seulement, page demandée. */
export function pickMembers<T extends Member>(
  members: readonly T[],
  o: { search: string; onlyRewards: boolean; page: string | string[] | undefined },
) {
  const words = repeatKey(o.search).split(" ").filter(Boolean);
  const list = members.filter((m) => {
    if (o.onlyRewards && m.state.available <= 0) return false;
    const name = repeatKey(`${m.firstName ?? ""} ${m.lastName ?? ""}`);
    return words.every((w) => name.includes(w));
  });
  const pages = Math.max(1, Math.ceil(list.length / MEMBERS_PER_PAGE));
  const n = typeof o.page === "string" && /^\d{1,6}$/.test(o.page) ? Number(o.page) : 1;
  const page = Math.min(pages, Math.max(1, n));
  return { items: list.slice((page - 1) * MEMBERS_PER_PAGE, page * MEMBERS_PER_PAGE), total: list.length, page, pages };
}
