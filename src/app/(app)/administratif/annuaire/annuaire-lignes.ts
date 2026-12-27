/** Annuaire : lignes affichées, recherche et filtres (sans affichage). */
import { TRADE_GROUPS, tradeOf } from "@/lib/administratif/directory";
import { motsMetier } from "@/lib/administratif/mots-cherches";
import { chiffresTelephone, trouveMots } from "@/lib/format/sans-accent";
import type { DirectoryContact, LinkedContact } from "@/lib/services/administratif/administratif-annuaire";
import { type ContactDraft } from "./contact-dialog";

const digits = (s: string) => s.replace(/\D/g, "");

export type Row = {
  id: string;
  name: string;
  trade: string;
  what: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  group: string;
  contact: DirectoryContact | null;
  linked: LinkedContact | null;
};

export const toDraft = (c: DirectoryContact): ContactDraft => ({
  id: c.id,
  name: c.name,
  trade: c.trade,
  contactName: c.contactName ?? "",
  phone: c.phone ?? "",
  email: c.email ?? "",
  siret: c.siret ?? "",
  addressLine: c.addressLine ?? "",
  postalCode: c.postalCode ?? "",
  city: c.city ?? "",
  note: c.note ?? "",
  urgent: c.urgent,
});

/** Contacts saisis, puis fournisseurs et prestataires repris des autres modules. */
export const lignesAnnuaire = (contacts: DirectoryContact[], linked: LinkedContact[]): Row[] => [
  ...contacts.map((c) => ({
    id: c.id,
    name: c.name,
    trade: c.trade,
    what: tradeOf(c.trade).label,
    phone: c.phone,
    email: c.email,
    note: [c.contactName, c.note].filter(Boolean).join(" · ") || null,
    group: tradeOf(c.trade).group,
    contact: c,
    linked: null,
  })),
  ...linked.map((l) => ({
    id: l.id,
    name: l.name,
    trade: l.trade,
    what: l.source === "Achats" ? "Fournisseur" : tradeOf(l.trade).label,
    phone: l.phone,
    email: l.email,
    note: l.detail,
    group: l.source === "Achats" ? "fournisseurs" : tradeOf(l.trade).group,
    contact: null,
    linked: l,
  })),
];

/**
 * Lignes du mot cherché ; sans recherche, celles du filtre choisi. Le métier se trouve par son nom et par celui de la personne :
 * « plomberie » et « plombier » (C12-165). Mêmes règles que les autres recherches d'ALTAIR : mots dans n'importe quel ordre,
 * « +33 6 12 » comme « 06 12 ».
 */
export const lignesTrouvees = (rows: Row[], needle: string, filter: string) => {
  const phone = digits(needle).length > 2 ? chiffresTelephone(needle) : "";
  return rows.filter((r) => {
    if (needle) {
      const trade = r.group === "fournisseurs" ? null : `${tradeOf(r.trade).short} ${motsMetier(r.trade)}`;
      return (
        trouveMots([r.name, r.what, trade, r.note, r.email].filter(Boolean).join(" "), needle) ||
        (!!phone && digits(r.phone ?? "").includes(phone))
      );
    }
    if (filter === "tous") return r.group !== "fournisseurs";
    return r.group === filter;
  });
};

export const filtres = (rows: Row[], suppliers: number) => [
  { key: "tous", label: "Tous", count: rows.length - suppliers },
  ...TRADE_GROUPS.map((g) => ({
    key: g.code as string,
    label: g.label,
    count: rows.filter((r) => r.group === g.code).length,
  })),
  ...(suppliers ? [{ key: "fournisseurs", label: "Fournisseurs", count: suppliers }] : []),
];
