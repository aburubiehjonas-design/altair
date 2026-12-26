/** Listes de factures de l'Admin › Abonnements (C14-171) : recherche et pages. Fonctions pures. */
import { centsLabel } from "@/lib/billing/pricing";
import { trouve } from "@/lib/format/sans-accent";

export const PER_PAGE = 25;

/** Une page de la liste ; une page demandée trop loin donne la dernière. */
export function pageOf<T>(rows: readonly T[], page: number) {
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const shown = Math.min(pages, Math.max(1, page));
  return { rows: rows.slice((shown - 1) * PER_PAGE, shown * PER_PAGE), total: rows.length, page: shown, pages };
}

type Row = { number: string; place: string; ttcCents: number };
const plain = (v: string) => v.replace(/[\s€]/g, "").replace(".", ",");

/** Factures dont la référence, le client, le restaurant ou le montant correspond à ce qu'on lit sur le relevé bancaire. */
export function invoicesShown<T extends Row>(
  rows: readonly T[],
  { q, page, client }: { q: string; page: number; client: (row: T) => string },
) {
  // Un montant se cherche avec ses centimes : « 298 » seul retiendrait aussi des références.
  const amount = /^\d+,\d{2}$/.test(plain(q)) ? plain(q) : null;
  const found = q
    ? rows.filter(
        (r) =>
          [r.number, r.place, client(r)].some((v) => trouve(v, q)) ||
          (amount !== null && plain(centsLabel(r.ttcCents)) === amount),
      )
    : rows;
  return pageOf(found, page);
}
