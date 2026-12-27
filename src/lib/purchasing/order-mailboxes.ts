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
