import { estAdresseMail } from "@/lib/format/adresse-mail";

/** Adresse qui reçoit les bons de commande : la boîte « commandes » du fournisseur, à défaut l'e-mail de sa fiche. */
export function orderMailboxes(s: { orderEmail?: string | null; email?: string | null }): string[] {
  const list = (s.orderEmail ?? "")
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter((x) => estAdresseMail(x));
  if (list.length) return [...new Set(list)].slice(0, 5);
  const e = s.email?.trim().toLowerCase();
  return e ? [e] : [];
}

/** Adresse qui reçoit les demandes d'avoir : l'e-mail de la fiche, à défaut la boîte « commandes » du fournisseur. */
export const creditMailboxes = (s: { orderEmail?: string | null; email?: string | null }): string[] =>
  orderMailboxes({ orderEmail: s.email ? null : s.orderEmail, email: s.email });
