/**
 * Import d'une liste de fournisseurs et de leurs articles (v0.216, demande du porteur : « je t'exporte les fournisseurs…
 * et les articles »). Deux formes reconnues :
 * - un export en plusieurs onglets d'un logiciel d'achats (onglets « Fournisseurs », « Profils », « Sites », « Contacts » ;
 *   articles dans un second fichier : « Nom du fournisseur », « Nom », « Code article », « Prix HT », « Conditionnement de facturation »…) ;
 * - un simple tableau (Excel ou CSV) dont les colonnes sont reconnues par leur titre (nom, e-mail, téléphone, SIRET, adresse…).
 * Rien n'est écrit ici : la lecture produit un aperçu, l'écriture est dans `src/lib/services/purchasing/supplier-import.ts`.
 */
import { fileVatColumn } from "@/lib/purchasing/import-vat";
import { cleNom } from "@/lib/format/sans-accent";
import { estAdresseMail } from "@/lib/format/adresse-mail";
import { D } from "@/lib/finance";
import {
  PriceListError,
  extractPriceRows,
  isTotalRow,
  normalizeLabel,
  notPurchasePrice,
  parseAmountCell,
  readTable,
  readSheets,
  scientificCell,
} from "./price-list";
import { isBareContainer, readFileUnit } from "@/lib/purchasing/file-unit";
import { isMeasureUnit } from "@/lib/finance/stock";
import { unitFromText } from "@/lib/purchasing/product-images";

export type Sheet = { name: string; rows: string[][] };

export interface SupplierCandidate {
  /** Clé du fichier (identifiant du fournisseur, sinon son nom complet) : relie les articles. */
  key: string;
  name: string;
  /** Famille donnée par le fichier (« Boisson », « Fruits & Légumes »…), gardée en note. */
  family: string | null;
  defaultCategory: "food" | "beverage" | "cleaning_maintenance" | "other";
  orderEmails: string[];
  email: string | null;
  contactName: string | null;
  phone: string | null;
  siret: string | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  minOrderHt: string | null;
  /** Minimum écrit autrement qu'en euros (« 24 bouteilles », « 6 cartons »), gardé tel quel (C03-366). */
  minimumText?: string;
  deliveryFeeHt: string | null;
  /** Frais offerts dès le minimum de commande atteint. */
  feeWaivedAtMinimum: boolean;
  customerRef: string | null;
  /** Planning fournisseurs (v0.225) : règle de commande, franco, cas particulier, jours de livraison ; remplace ceux de la fiche. */
  planning?: SupplierPlanning;
  /** Livraison écrite dans un simple tableau (C03-378) : remplit une nouvelle fiche, ou les cases vides d'une fiche existante. */
  delivery?: SupplierDelivery;
}

export interface SupplierDelivery extends Pick<SupplierPlanning, "leadTimeDays" | "orderCutoff" | "deliveryDays"> {
  /** Texte qu'ALTAIR ne sait pas suivre (« 2 fois par semaine »), gardé en note au lieu de disparaître. */
  note: string | null;
}

export interface SupplierPlanning {
  leadTimeDays: number | null;
  orderCutoff: string | null;
  /** Jours de livraison ISO (1 = lundi … 7 = dimanche). */
  deliveryDays: number[];
  /** Franco en euros HT ; null si « Sans franco » ou franco non monétaire (gardé dans orderNote). */
  minOrderHt: string | null;
  orderNote: string | null;
}

export interface ArticleCandidate {
  supplierKey: string;
  supplierLabel: string;
  name: string;
  ref: string | null;
  /** Unité de stock ALTAIR (kg, L, pièce, bouteille…). */
  unit: string;
  /** Prix HT par unité de stock (6 décimales au plus). */
  unitPriceHt: string;
  /** Conditionnement facturé (« Bocal », « Colis ») et son contenu en unités de stock, ou null (vendu à l'unité). */
  packLabel: string | null;
  packSize: string | null;
  /** Prix HT du conditionnement tel qu'écrit dans le fichier. */
  packPriceHt: string | null;
  /** Famille du produit donnée par le fichier (export « produits », v0.225), sinon devinée d'après le nom. */
  family?: string | null;
  /** TVA écrite dans le fichier. */
  vat?: string | null;
}

/** Taux de TVA de chaque ligne sous l'en-tête ; vide si le fichier n'a pas de colonne TVA. */
const vatByRow = (table: string[][], header: number, col: number): Map<string[], string | null> => {
  if (col < 0) return new Map();
  const rows = table.slice(header + 1);
  const rates = fileVatColumn(rows.map((r) => cell(r, col)));
  return new Map(rows.map((r, i) => [r, rates[i]!]));
};
const estMail = (v: string) => estAdresseMail(v) && !/[,;]/.test(v);
const cell = (r: string[] | undefined, i: number) => (i >= 0 ? (r?.[i] ?? "").trim() : "");
const yes = (v: string) => /^(oui|yes|true|1|vrai)$/i.test(v.trim());
const VAT_HEADERS = ["TVA", "Taux TVA", "Taux de TVA", "TVA %", "% TVA", "TVA (%)", "Taux de TVA (%)"] as const;
const headerIndex = (header: string[]) => {
  const norm = header.map((h) => normalizeLabel(h));
  return (...names: string[]) => {
    for (const n of names) {
      const i = norm.indexOf(normalizeLabel(n));
      if (i >= 0) return i;
    }
    return -1;
  };
};
const amount = (raw: string) => {
  const p = parseAmountCell(raw);
  return p === null ? null : new D(p).toDecimalPlaces(2).toFixed(2);
};

/** Famille d'achat d'après le préfixe « Famille - Nom » (« Boisson - France Boisson »). */
export function categoryOfFamily(family: string | null): SupplierCandidate["defaultCategory"] {
  const f = normalizeLabel(family ?? "");
  if (/\b(boisson|boissons|vin|vins|champagne|biere|bieres|the|cafe|spiritueux)\b/.test(f)) return "beverage";
  if (/\b(hygiene|consommable|consommables|entretien|nettoyage)\b/.test(f)) return "cleaning_maintenance";
  if (/\b(materiel|divers|emballage|emballages)\b/.test(f)) return "other";
  return "food";
}

/** « Boisson - France Boisson » → famille « Boisson », nom « France Boisson ». */
export function splitFamily(full: string): { family: string | null; name: string } {
  const m = /^(.{2,40}?)\s+-\s+(.{2,})$/.exec(full.trim());
  return m ? { family: m[1]!.trim(), name: m[2]!.trim() } : { family: null, name: full.trim() };
}

const sheetOf = (sheets: Sheet[], ...names: string[]) =>
  sheets.find((s) => names.some((n) => normalizeLabel(s.name) === normalizeLabel(n)));

/** Familles d'achat reconnues devant un nom ; « Transgourmet - IDF » n'en a pas et garde son nom entier. */
const FAMILY_WORD =
  /\b(boissons?|vins?|champagnes?|bieres?|cafes?|thes?|spiritueux|viandes?|volailles?|boucherie|charcuterie|poissons?|maree|fruits?|legumes?|primeurs?|cremerie|fromages?|laitiers?|epicerie|surgeles?|glaces?|boulangerie|patisserie|pains?|traiteur|hygiene|consommables?|entretien|nettoyage|materiel|emballages?|divers|alimentaire|cuisine|bar)\b/;
const splitKnownFamily = (full: string) => {
  const s = splitFamily(full);
  return s.family && FAMILY_WORD.test(normalizeLabel(s.family)) ? s : { family: null, name: full.trim() };
};
/** Excel retire le zéro de tête d'un nombre : « 06000 » devient 6000, « 06 12 34 56 78 » devient 612345678. */
const postal = (raw: string) => {
  // « 75 011 », « 75011.0 » d'un tableur.
  const v = /^\d{2} \d{3}$|^\d{4,5}\.0$/.test(raw) ? raw.replace(/ |\.0$/g, "") : raw;
  return (/^\d{4}$/.test(v) ? `0${v}` : v) || null;
};
const phoneOf = (v: string) => (/^[1-9](?:[ .-]?\d){8}$/.test(v) ? `0${v}` : v.slice(0, 30)) || null;

type Onglet = { h: ReturnType<typeof headerIndex>; rows: string[][] };
const onglet = (s: Sheet | undefined): Onglet | null =>
  s ? { h: headerIndex(s.rows[0] ?? []), rows: s.rows.slice(1) } : null;

/** Adresse et conditions du profil ; vides sans profil. */
function profilLu(profile: string[] | undefined, P: Onglet | null) {
  if (!profile || !P)
    return {
      addressLine: null,
      postalCode: null,
      city: null,
      minOrderHt: null,
      deliveryFeeHt: null,
      feeWaivedAtMinimum: false,
    };
  const lue = (titre: string) => cell(profile, P.h(titre));
  const fee = amount(lue("Frais de livraison H.T"));
  return {
    addressLine: [lue("Adresse"), lue("Complément d'adresse")].filter(Boolean).join(", ") || null,
    postalCode: lue("Code postal") || null,
    city: lue("Ville") || null,
    minOrderHt: amount(lue("Montant minimum de commande H.T")),
    deliveryFeeHt: fee && new D(fee).gt(0) ? fee : null,
    feeWaivedAtMinimum: yes(lue("Annuler les frais de livraison si la commande est supérieure au minimum de commande")),
  };
}

/** Adresses de commande, puis le contact : celui qui reçoit les bons de commande, sinon le premier. */
function contactsLus(people: string[][], C: Onglet | null) {
  if (!C) return { orderEmails: [], email: null, contactName: null, phone: null };
  const receivesOrders = (c: string[]) => yes(cell(c, C.h("Reçoit les bons de commande")));
  const mails = (list: string[][]) => [
    ...new Set(list.map((c) => cell(c, C.h("Adresse mail")).toLowerCase()).filter((m) => estMail(m))),
  ];
  const orderEmails = mails(people.filter(receivesOrders)).slice(0, 5);
  const first = people.find(receivesOrders) ?? people[0];
  return {
    orderEmails,
    email: orderEmails[0] ?? mails(people)[0] ?? null,
    contactName: first ? cell(first, C.h("Nom")) || null : null,
    phone:
      people
        .map((c) => cell(c, C.h("Téléphone")))
        .find(Boolean)
        ?.slice(0, 30) ?? null,
  };
}

/** Export en onglets (Fournisseurs / Profils / Sites / Contacts). Le profil rattaché à un site l'emporte, sinon le premier. */
export function suppliersFromWorkbook(sheets: Sheet[]): SupplierCandidate[] | null {
  const main = sheetOf(sheets, "Fournisseurs");
  if (!main || !sheetOf(sheets, "Profils", "Contacts")) return null;
  const [mh = [], ...mrows] = main.rows;
  const mi = headerIndex(mh);
  const cId = mi("Identifiant Fournisseur"),
    cName = mi("Nom du fournisseur");
  if (cName < 0) return null;
  const P = onglet(sheetOf(sheets, "Profils")),
    S = onglet(sheetOf(sheets, "Sites")),
    C = onglet(sheetOf(sheets, "Contacts"));
  const siteProfiles = new Map<string, string>();
  if (S)
    for (const r of S.rows) {
      const p = cell(r, S.h("Identifiant du profil"));
      if (p) siteProfiles.set(p, cell(r, S.h("Référence client")));
    }
  const out: SupplierCandidate[] = [];
  const seen = new Set<string>();
  for (const r of mrows) {
    const full = cell(r, cName);
    if (!full) continue;
    const key = cell(r, cId) || full;
    if (seen.has(key)) continue;
    seen.add(key);
    const { family, name } = splitFamily(full);
    const own = (P?.rows ?? []).filter((p) =>
      cId >= 0 ? cell(p, P!.h("Identifiant Fournisseur")) === key : cell(p, P!.h("Nom du fournisseur")) === full,
    );
    const profile = own.find((p) => siteProfiles.has(cell(p, P!.h("Identifiant du profil")))) ?? own[0];
    const pid = profile ? cell(profile, P!.h("Identifiant du profil")) : "";
    const people = (C?.rows ?? []).filter((c) =>
      pid ? cell(c, C!.h("Identifiant du profil")) === pid : cell(c, C!.h("Identifiant Fournisseur")) === key,
    );
    out.push({
      key,
      name,
      family,
      defaultCategory: categoryOfFamily(family),
      ...contactsLus(people, C),
      siret: null,
      ...profilLu(profile, P),
      customerRef: pid ? siteProfiles.get(pid) || null : null,
    });
  }
  return out;
}

/** Titres de colonnes tels que les restaurants les écrivent (C03-302) ; le premier de la liste présent dans le fichier est lu. */
const SUPPLIER_COLUMNS = {
  name: [
    "Nom du fournisseur",
    "Nom fournisseur",
    "Fournisseur",
    "Fournisseurs",
    "Raison sociale",
    "Nom de la société",
  ].concat(["Nom société", "Société", "Entreprise", "Enseigne", "Nom"]),
  mail: ["E-mail des commandes", "Email des commandes", "Mail des commandes", "Email commandes", "Mail commandes"]
    .concat(["E-mail commande", "Email commande", "Mail commande", "Adresse e-mail", "Adresse email", "Adresse mail"])
    .concat(["E-mail", "Email", "Mail", "Mails", "Emails", "E-mails", "Courriel"]),
  phone: [
    "Téléphone",
    "Tel",
    "Tél",
    "Téléphones",
    "Numéro de téléphone",
    "N° de téléphone",
    "N° téléphone",
    "N° tel",
  ].concat(["Téléphone fixe", "Tél fixe", "Mobile", "Portable", "Tél portable", "Téléphone portable"]),
  contact: ["Contact", "Nom du contact", "Interlocuteur", "Commercial", "Nom du commercial"],
  siret: ["SIRET", "N° SIRET", "Numéro SIRET"],
  address: ["Adresse", "Adresse postale", "Adresse 1", "Rue"],
  postal: ["Code postal", "CP", "C.P."],
  city: ["Ville", "Commune"],
  /** « 75011 Paris » dans une seule case. */
  postalCity: ["Code postal et ville", "Code postal ville", "Code postal / Ville", "CP Ville", "CP et ville"],
  minimum: ["Minimum de commande", "Minimum de commande HT", "Minimum commande", "Minimum", "Mini de commande"].concat([
    "Franco",
    "Franco HT",
    "Franco de port",
    "Franco de port HT",
  ]),
  fee: ["Frais de livraison", "Frais de livraison HT", "Frais de port", "Frais de port HT"],
  customer: [
    "Numéro client",
    "Numéro de client",
    "Référence client",
    "N° client",
    "N° de client",
    "Code client",
  ].concat(["N° compte client"]),
  family: ["Catégorie", "Famille", "Type", "Activité"],
  days: [
    "Jours de livraison",
    "Jour de livraison",
    "Jours livraison",
    "Jour livraison",
    "Livraison",
    "Livraisons",
  ].concat(["Jours livrés", "Livre le"]),
  lead: ["Délai", "Délai de livraison", "Délai livraison", "Délai de livraison (jours)", "Délai (jours)"],
  cutoff: ["Heure limite", "Heure limite de commande", "Heure limite commande", "Limite de commande"].concat([
    "Commande avant",
    "Commander avant",
  ]),
  remark: ["Cas particulier", "Remarque", "Remarques", "Commentaire", "Commentaires", "Note", "Notes", "Observations"],
};
const SUPPLIER_NAMES = new Set(SUPPLIER_COLUMNS.name.map(normalizeLabel));

const DAY = "lun(?:di)?|mar(?:di)?|mer(?:credi)?|jeu(?:di)?|ven(?:dredi)?|sam(?:edi)?|dim(?:anche)?";
const dayNumber = (word: string) => PLANNING_DAYS.findIndex(([short]) => word.startsWith(short)) + 1;
/** « Lundi, jeudi », « lun-mer-ven », « du mardi au samedi », « tous les jours sauf dimanche » → jours ISO ; null si illisible. */
export function parseDeliveryDays(raw: string): number[] | null {
  const t = normalizeLabel(raw.slice(0, 200));
  const [kept = "", without] = t.split(/ ?\b(?:sauf|hors)\b ?/);
  const read = (text: string): number[] | null => {
    const days = new Set<number>();
    const rest = text
      .replace(/^(?:tous les jours|7j 7|7 jours sur 7)$/, () => {
        for (let d = 1; d <= 7; d++) days.add(d);
        return "";
      })
      .replace(new RegExp(`(?:du )?\\b(${DAY}) (?:au|a) (${DAY})\\b`, "g"), (_, a: string, b: string) => {
        for (let d = dayNumber(a); ; d = (d % 7) + 1) {
          days.add(d);
          if (d === dayNumber(b)) return "";
        }
      })
      .replace(new RegExp(`\\b(${DAY})s?\\b`, "g"), (_, a: string) => {
        days.add(dayNumber(a));
        return "";
      });
    return days.size && !rest.replace(/\b(?:le|les|et|ou|jours?|livraison)\b/g, "").trim() ? [...days] : null;
  };
  const on = read(kept.trim());
  const off = without === undefined ? [] : read(without.trim());
  if (!on || !off) return null;
  const days = on.filter((d) => !off.includes(d)).sort((a, b) => a - b);
  return days.length ? days : null;
}

/** « J+1 », « 48 h », « 2 jours », « Jour même », « 1 » → jours ; null si illisible. */
export function parseLeadTime(raw: string): number | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 40);
  if (/^(?:le )?jour m[eê]me$|^j$/.test(t)) return 0;
  const hours = /^(24|48|72|96) ?h(?:eures?)?$/.exec(t);
  if (hours) return Number(hours[1]) / 24;
  const days = /^(?:j ?\+ ?)?(\d{1,2})(?: ?j(?:ours?)?)?$/.exec(t);
  // « 30 jours » dans une colonne « Délai » est un délai de paiement : gardé en note.
  return days && Number(days[1]) <= 14 ? Number(days[1]) : null;
}

/** Livraison d'une ligne : jours (une case, ou une colonne par jour), délai, heure limite ; undefined si rien n'est écrit. */
function readDelivery(
  days: string,
  ticked: number[],
  lead: string,
  cutoff: string,
  remark: string,
): SupplierDelivery | undefined {
  const blank = (v: string) => /^[-–—?]*$/.test(v);
  const deliveryDays = ticked.length ? ticked : blank(days) ? null : parseDeliveryDays(days);
  const leadTimeDays = blank(lead) ? null : parseLeadTime(lead);
  const orderCutoff = blank(cutoff) ? null : parseOrderRule(cutoff).orderCutoff;
  const lost = [
    !blank(days) && !deliveryDays ? `Livraison : ${days}` : null,
    !blank(lead) && leadTimeDays === null ? `Délai : ${lead}` : null,
    !blank(cutoff) && orderCutoff === null ? `Heure limite : ${cutoff}` : null,
    blank(remark) ? null : remark,
  ].filter(Boolean);
  if (!deliveryDays && leadTimeDays === null && !orderCutoff && !lost.length) return undefined;
  return {
    leadTimeDays,
    orderCutoff,
    // Les 7 jours : la fiche garde une liste vide, qui veut dire « tous les jours ».
    deliveryDays: deliveryDays && deliveryDays.length < 7 ? deliveryDays : [],
    note: lost.join(" · ").slice(0, 300) || null,
  };
}

/** Simple tableau : une ligne par fournisseur, colonnes reconnues par leur titre. */
export function suppliersFromTable(table: string[][]): SupplierCandidate[] {
  const hi = table.findIndex((r) => r.some((c) => SUPPLIER_NAMES.has(normalizeLabel(c))));
  if (hi < 0)
    throw new PriceListError("En-tête introuvable : le fichier doit contenir une colonne « Nom » ou « Fournisseur ».", {
      code: "introuvable",
    });
  const h = headerIndex(table[hi]!);
  const at = Object.fromEntries(Object.entries(SUPPLIER_COLUMNS).map(([k, names]) => [k, h(...names)])) as Record<
    keyof typeof SUPPLIER_COLUMNS,
    number
  >;
  const dayColumns = PLANNING_DAYS.map((names) => h(...names));
  const byName = new Map<string, SupplierCandidate>();
  for (const r of table.slice(hi + 1)) {
    const full = cell(r, at.name);
    // Titres répétés en haut de chaque page imprimée.
    if (!full || full === cell(table[hi]!, at.name) || isTotalRow({ ref: null, name: full })) continue;
    const { family, name } = splitKnownFamily(full);
    const minimum = parseFranco(cell(r, at.minimum));
    const mails = cell(r, at.mail)
      .split(/[\s,;/<>]+/)
      .map((m) => m.toLowerCase())
      .filter((m) => estMail(m));
    // Excel écrit un long numéro « 1.2345678901234E13 » : lu, sauf s'il est arrondi (« 1.23457E+13 »), donc faux.
    const rawSiret = cell(r, at.siret);
    const siret = ((/^\d\.\d{11,}E/i.test(rawSiret) && scientificCell(rawSiret)) || rawSiret).replace(/[\s.]/g, "");
    const cat = cell(r, at.family);
    const both = /^(\d{4,5})\s*[-,]?\s+(.+)$/.exec(cell(r, at.postalCity));
    const ticked = dayColumns.flatMap((c, i) => (ticks(cell(r, c)) ? [i + 1] : []));
    const delivery = readDelivery(cell(r, at.days), ticked, cell(r, at.lead), cell(r, at.cutoff), cell(r, at.remark));
    const read: SupplierCandidate = {
      key: full,
      name,
      family: family ?? (cat || null),
      defaultCategory: categoryOfFamily(family ?? cat),
      orderEmails: [...new Set(mails)].slice(0, 5),
      email: mails[0] ?? null,
      contactName: cell(r, at.contact) || null,
      phone: phoneOf(cell(r, at.phone)),
      siret: /^\d{14}$/.test(siret) ? siret : null,
      addressLine: cell(r, at.address) || null,
      postalCode: postal(cell(r, at.postal) || (both?.[1] ?? "")),
      city: cell(r, at.city) || both?.[2] || null,
      minOrderHt: minimum.minOrderHt,
      ...(minimum.text ? { minimumText: minimum.text } : {}),
      deliveryFeeHt: amount(cell(r, at.fee)),
      feeWaivedAtMinimum: false,
      customerRef: cell(r, at.customer) || null,
      ...(delivery ? { delivery } : {}),
    };
    // Un contact par ligne : le même fournisseur revient, il n'est créé qu'une fois et garde toutes ses adresses.
    const same = byName.get(cleNom(full));
    if (!same) {
      byName.set(cleNom(full), read);
      continue;
    }
    same.orderEmails = [...new Set([...same.orderEmails, ...read.orderEmails])].slice(0, 5);
    const { key: _k, name: _n, defaultCategory: _c, orderEmails: _o, feeWaivedAtMinimum: _f, ...rest } = read;
    for (const [k, v] of Object.entries(rest)) {
      const f = k as keyof typeof rest;
      if ((same[f] ?? null) === null && v !== null) Object.assign(same, { [f]: v });
    }
  }
  return [...byName.values()];
}

/** « Carton 2,5kg x 4 » se lit « Carton 4 x 2,5kg » : 10 kg, pas 4 pièces (C19-234). */
const countFirst = (label: string) =>
  label.replace(
    /(^| )(\d{1,5}(?:[.,]\d{1,4})?) ?(kg|g|gr|l|cl|ml) ?[x×*] ?(\d{1,4})$/i,
    (_, before: string, size: string, unit: string, count: string) => `${before}${count} x ${size}${unit}`,
  );

/** « Colis de », « Sac x » : le mot seul. */
const word = (raw: string) =>
  raw
    .trim()
    .replace(/(^|\s)(x|de|d')$/i, "")
    .trim()
    .slice(0, 40);

/** Quantité et unité de stock du contenu : « 70 cl » → 0,7 L, « 800 g » → 0,8 kg. */
function contenuLu(nombre: string, mot: string): { qty: D; unit: string | null } {
  let qty = new D(nombre.replace(",", "."));
  const raw = normalizeLabel(mot);
  let unit =
    unitFromText(raw) ??
    (/^(sac|sacs|sachet|sachets|piece|pieces|unite|unites|portion|portions|tranche|tranches|oeufs?|canettes?|bottes?|pots?|boites?|btes?|barquettes?|flacons?|rouleaux|dosettes?|capsules?)$/.test(
      raw,
    ) || !raw
      ? "pièce"
      : null);
  if (raw === "dl") {
    unit = "L";
    qty = qty.div(10);
  }
  if (raw === "ml") {
    unit = "L";
    qty = qty.div(1000);
  }
  if (unit === "g") {
    unit = "kg";
    qty = qty.div(1000);
  }
  if (unit === "cl") {
    unit = "L";
    qty = qty.div(100);
  }
  return { qty, unit };
}

/** Contenu écrit dans le libellé : « Sac x5kg », « Sac 5kg », « 1 kg », « Boite X 40 sacs », « Colis x6l ». */
function contenuDuLibelle(l: string): { unit: string; packLabel: string | null; packSize: string | null } | null {
  const m = /^(.*?)\s*(?:x\s*)?(\d+(?:[.,]\d+)?)\s*([a-zA-Zéèè]+)?\s*$/i.exec(l);
  if (!m) return null;
  const box = word(m[1] ?? "");
  const { qty, unit: lue } = contenuLu(m[2]!, m[3] ?? "");
  if (!lue || !qty.gt(0)) return null;
  const unit = lue === "colis" || lue === "carton" ? "pièce" : lue;
  const wordUnit = unitFromText(box);
  // « Bouteille 70cl » : on compte des bouteilles ; « 1 kg », « Piece x1 » : l'unité seule.
  if (wordUnit === "bouteille") return { unit: "bouteille", packLabel: null, packSize: null };
  if (qty.eq(1) && (!box || wordUnit === unit || (wordUnit === "pièce" && unit === "pièce")))
    return { unit, packLabel: null, packSize: null };
  if (qty.eq(1) && !wordUnit) return { unit, packLabel: null, packSize: null };
  return { unit, packLabel: box || "Colis", packSize: qty.toDecimalPlaces(4).toFixed(4) };
}

/**
 * Conditionnement facturé → unité de stock et contenu. « Kg », « 1 kg » → kg à l'unité ; « Bouteille 70cl » → bouteille ;
 * « Bocal x1,7kg » → bocal de 1,7 kg ; « Boite 800g » → boîte de 0,8 kg ; « Colis x6l » → colis de 6 L ; « Boite » avec une
 * équivalence de 40 → boîte de 40 pièces. Sinon : vendu à l'unité (pièce).
 */
export function readPackaging(
  label: string,
  equivalence: string | null,
  _name: string,
): { unit: string; packLabel: string | null; packSize: string | null } {
  // « 5 kg (2 sachets) », « Colis 10 kg env. » : la précision ne change pas le contenu.
  const l =
    label
      .slice(0, 200)
      .replace(/œ/g, "oe")
      .replace(/\s+/g, " ")
      .replace(/ ?\([^()]*\)$/, "")
      .replace(/ env(iron)?\.?$/i, "")
      .trim() || label.trim().slice(0, 200);
  // « 100 g » n'est pas « g » : pris pour l'unité seule, le prix des 100 g devenait le prix du gramme (C03-230).
  const alone = l.replace(/^1 (?=\D+$)/, "");
  const direct = /\d/.test(alone) ? null : unitFromText(alone);
  if (direct && !["colis", "carton", "lot"].includes(direct)) return { unit: direct, packLabel: null, packSize: null };
  // « Boite 4/4 », « Bac 1/2 » : un format, pas une contenance.
  if (/\d\s*\/\s*\d/.test(l)) return { unit: "pièce", packLabel: null, packSize: null };
  // « Pack de 24 canettes 33cl » se lit « 24 x 33cl » : 7,92 L, pas 0,33 (C03-230).
  const packed = countFirst(l).replace(
    /(\d{1,4}) ?(?:canettes?|bouteilles?|btl?s?|boites?|boîtes?|pots?|briques?|sachets?|poches?|barquettes?|flacons?) (?:de |x ?)?(?=\d{1,5}(?:[.,]\d{1,4})? ?(?:kg|g|gr|l|cl|ml)$)/i,
    "$1 x ",
  );
  // « Carton 12x75cl », « Colis 6 x 1 L » : plusieurs contenants d'un même contenu, soit 9 L et 6 L (audit 24/12 : lu 0,75 et 1).
  const many = /^(.*?)\s*(\d{1,4})\s*[x×*]\s*(\d{1,5}(?:[.,]\d{1,4})?)\s*(kg|g|gr|l|cl|ml)$/i.exec(
    /^1 x /.test(packed) ? countFirst(l) : packed,
  );
  const each = many ? baseQuantity(`${many[3]} ${many[4]}`) : null;
  if (many && each && Number(many[2]) > 0)
    return {
      unit: each.unit,
      packLabel: word(many[1]!) || "Colis",
      packSize: each.qty.times(many[2]!).toDecimalPlaces(4).toFixed(4),
    };
  const contenu = contenuDuLibelle(l);
  if (contenu) return contenu;
  // Seule l'équivalence est connue : un nombre entier (> 1) de pièces par conditionnement.
  const eq = equivalence ? parseAmountCell(equivalence) : null;
  if (eq && new D(eq).gt(1) && new D(eq).isInteger()) {
    return { unit: "pièce", packLabel: (l || "Colis").slice(0, 40), packSize: new D(eq).toFixed(4) };
  }
  // « Douzaine », « 12/carton », « 2 douzaines » : le compte est écrit, le prix n'est pas celui d'une pièce (CA03-24).
  const counted = readFileUnit(l);
  const n = counted && !counted.each && !isMeasureUnit(counted.unit) ? (counted.count ?? counted.quantity) : "1";
  if (n !== "1") return { unit: "pièce", packLabel: l.slice(0, 40), packSize: new D(n).toFixed(4) };
  return { unit: direct ?? (normalizeLabel(l) === "litre" ? "L" : "pièce"), packLabel: null, packSize: null };
}

/** Articles (un fichier, une ligne par article et par fournisseur). Seules les lignes actives sont gardées. */
export function articlesFromTable(table: string[][]): ArticleCandidate[] {
  const hi = table.findIndex(
    (r) =>
      r.some((c) => normalizeLabel(c) === "prix ht") &&
      r.some((c) => /^(nom|designation|article|libelle)$/.test(normalizeLabel(c))),
  );
  if (hi < 0) return [];
  const h = headerIndex(table[hi]!);
  const cSupId = h("Identifiant du fournisseur", "Identifiant Fournisseur"),
    cSup = h("Nom du fournisseur", "Fournisseur");
  const cName = h("Nom", "Désignation", "Article", "Libellé"),
    cRef = h("Code article", "Référence", "Ref"),
    cPrice = h("Prix HT");
  const cPack = h("Conditionnement de facturation", "Conditionnement", "Unité"),
    cEq = h("Équivalence avec l'unité de stockage"),
    cStatus = h("Statut");
  if (cSup < 0 || cName < 0 || cPrice < 0) return [];
  const vat = vatByRow(table, hi, h(...VAT_HEADERS));
  const out: ArticleCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const name = cell(r, cName).slice(0, 120),
      sup = cell(r, cSup),
      price = parseAmountCell(cell(r, cPrice));
    if (name.length < 2 || !sup || price === null) continue;
    const status = normalizeLabel(cell(r, cStatus));
    if (status && !["enabled", "actif", "active", "oui"].includes(status)) continue;
    const p = readPackaging(cell(r, cPack), cell(r, cEq) || null, name);
    const unitPrice = p.packSize ? new D(price).div(p.packSize) : new D(price);
    out.push({
      supplierKey: cell(r, cSupId) || sup,
      supplierLabel: sup,
      name,
      ref: cell(r, cRef).slice(0, 60) || null,
      unit: p.unit,
      unitPriceHt: unitPrice.toDecimalPlaces(6).toFixed(6),
      packLabel: p.packLabel,
      packSize: p.packSize,
      packPriceHt: p.packSize ? new D(price).toDecimalPlaces(6).toFixed(6) : null,
      vat: vat.get(r) ?? null,
    });
  }
  return out;
}

/** Mercuriale exportée par ALTAIR : son « Prix HT » est celui du « Contenu ». Lue comme un autre fichier, 19,20 € les 6 L devenait 19,20 € le litre (CMD-385). */
const isAltairExport = (table: string[][]) =>
  table.slice(0, 15).some((r) => {
    const h = headerIndex(r);
    return h("Prix HT") >= 0 && h("Contenu") >= 0 && h("Prix comparé HT", "Meilleur prix HT") >= 0;
  });

/** Colonne du fournisseur dans un tableau d'articles. « Nom » seul y est le nom du produit. */
const ARTICLE_SUPPLIER = ["Nom du fournisseur", "Nom fournisseur", "Fournisseur", "Fournisseurs"];

/**
 * Tableau tenu à la main (CMD-384) : « Fournisseur | Désignation | Unité | Prix unitaire HT », ou la mercuriale de tous les
 * fournisseurs exportée par ALTAIR. Seul le titre exact « Prix HT » était reconnu : les fournisseurs étaient créés et leurs
 * articles oubliés. Titres, unités et prix sont lus comme ceux du tarif d'un fournisseur.
 */
export function articlesFromPlainTable(table: string[][]): ArticleCandidate[] {
  const hi = table.slice(0, 15).findIndex((r) => headerIndex(r)(...ARTICLE_SUPPLIER) >= 0);
  if (hi < 0) return [];
  const header = table[hi]!;
  const cSup = headerIndex(header)(...ARTICLE_SUPPLIER),
    cFam = headerIndex(header)("Catégorie", "Famille"),
    cPack = header.findIndex((c) => /^(conditionnement|cond|contenance|format)\b/.test(normalizeLabel(c)));
  // Une liste de fournisseurs n'a pas de colonne de prix ; la colonne du fournisseur n'est pas le nom d'un produit.
  const titles = header.map((c, i) => (i === cSup ? "" : c));
  if (!titles.some((c) => /\b(prix|tarif|pu|puht|prixht|p u)\b/.test(normalizeLabel(c)))) return [];
  const rows = table.slice(hi + 1);
  let list;
  try {
    list = extractPriceRows([titles, ...rows]);
  } catch (e) {
    // Pas de colonne de désignation : ce n'est pas un tableau d'articles.
    if (e instanceof PriceListError && !/Trop de/.test(e.message)) return [];
    throw e;
  }
  if (!list.columns.name) return [];
  if (notPurchasePrice(list.columns.price))
    throw new PriceListError(
      `La colonne « ${list.columns.price} » n'est pas un prix d'achat HT. Ajoutez une colonne « Prix HT » à votre fichier, puis déposez-le de nouveau.`,
    );
  return list.rows.flatMap((r): ArticleCandidate[] => {
    // Deux tableaux côte à côte : la colonne du fournisseur ne dit plus à qui est la ligne.
    const row = rows[r.line - 2] ?? [];
    const sup = r.place ? "" : cell(row, cSup);
    const name = (r.name ?? "").slice(0, 120);
    if (name.length < 2 || !sup || r.price === null) return [];
    // « Colis » sans contenu connu : un prix au colis, jamais à la pièce (CA03-24).
    // Au tarif d'un seul fournisseur, « Carton de 6 » laisse le prix tel quel : chaque ligne s'y vérifie et la base se
    // choisit. Ici rien ne se vérifie ligne par ligne : le contenu écrit fait le prix, comme sous « Prix HT ».
    const pack = r.place ? "" : cell(row, cPack);
    const sold =
      !r.unit || (isBareContainer(r.unit) && pack && readPackaging(pack, null, name).packSize) ? pack : r.unit;
    const p = isBareContainer(sold)
      ? { unit: "colis", packLabel: null, packSize: null }
      : readPackaging(sold, null, name);
    const price = new D(r.price);
    return [
      {
        supplierKey: sup,
        supplierLabel: sup,
        name,
        ref: r.ref?.slice(0, 60) || null,
        unit: p.unit,
        unitPriceHt: (p.packSize ? price.div(p.packSize) : price).toDecimalPlaces(6).toFixed(6),
        packLabel: p.packLabel,
        packSize: p.packSize,
        packPriceHt: p.packSize ? price.toDecimalPlaces(6).toFixed(6) : null,
        // « Autres » : ce que l'export écrit pour un produit sans catégorie.
        family: /^autres?$/i.test(cell(row, cFam)) ? null : fileFamily(cell(row, cFam)),
        vat: r.vat ?? null,
      },
    ];
  });
}

/* ───────────── Exports « produits » et « références fournisseurs » d'un autre logiciel d'achats (v0.225) ─────────────
 * Le prix HT y est toujours donné pour l'UNITÉ DE BASE écrite à droite du conditionnement : « 1 pièce = 2,8 kg » → prix au kg,
 * colis de 2,8 kg ; « 1 pièce = 40 piece » → prix à la pièce, colis de 40 ; « 1 Bouteille = 1 × 75 cl » → prix à la bouteille.
 * Le conditionnement commandé (« Caisse », 6 unités facturées) donne le colis de commande. */

const num = (raw: string) => {
  const p = parseAmountCell(raw);
  return p === null ? null : new D(p);
};

/** Unité de base (kg, L, pièce) et quantité, d'après « 2,8 kg », « 40 piece », « 500 g », « 75 cl ». */
export function baseQuantity(text: string): { unit: "kg" | "L" | "pièce"; qty: D } | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Zéèêàç]+)\.?\s*$/.exec(text.trim());
  if (!m) return null;
  const qty = new D(m[1]!.replace(",", "."));
  const u = normalizeLabel(m[2]!);
  if (!qty.gt(0)) return null;
  if (["kg", "kilo", "kilos"].includes(u)) return { unit: "kg", qty };
  if (["g", "gr", "grammes"].includes(u)) return { unit: "kg", qty: qty.div(1000) };
  if (["l", "lt", "litre", "litres"].includes(u)) return { unit: "L", qty };
  if (u === "cl") return { unit: "L", qty: qty.div(100) };
  if (u === "ml") return { unit: "L", qty: qty.div(1000) };
  if (["piece", "pieces", "pce", "pcs", "pc", "unite", "unites", "u"].includes(u)) return { unit: "pièce", qty };
  return null;
}

/** Unité de stock ALTAIR d'un contenant compté à l'unité (« Bouteille », « Magnum » → bouteille ; « Canette », « Boîte »… → pièce). */
const countedUnit = (label: string) =>
  /^(bouteille|bouteilles|magnum|btl|bt)\b/.test(normalizeLabel(label)) ? "bouteille" : "pièce";
const cleanLabel = (label: string) =>
  label
    .replace(/^\s*\d+(?:[.,]\d+)?\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40) || "Colis";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface UnitPack {
  unit: string;
  packLabel: string | null;
  packSize: string | null;
}

/**
 * « 1 pièce = 2,8 kg » + conditionnement commandé (« Identique », « Colis », « Caisse X 6 ») et unités facturées par conditionnement
 * → unité de stock, colis de commande (en unités de stock). Null si le conditionnement n'a pas cette forme.
 */
export function readEquivalence(cond: string, ordered: string, perPack: string): UnitPack | null {
  const m = /^(\d+(?:[.,]\d+)?)?([^=]*)=(.+)$/.exec(cond.slice(0, 200).replace(/\s+/g, " ").trim());
  if (!m) return null;
  const left = (m[2] ?? "").trim(),
    right = m[3]!.trim();
  let unit: string, billed: D;
  const each = /^(\d+(?:[.,]\d+)?)\s*[×x]\s*(.+)$/i.exec(right);
  if (each) {
    // « 1 × 75 cl » : compté au contenant (bouteille, canette…), une unité par unité facturée.
    if (!baseQuantity(each[2]!)) return null;
    unit = countedUnit(left);
    billed = new D(each[1]!.replace(",", "."));
  } else {
    const b = baseQuantity(right);
    if (!b) return null;
    unit = b.unit;
    billed = b.qty;
  }
  if (!billed.gt(0)) return null;
  const sameAsBase = (label: string) => {
    const u = unitFromText(label);
    return u === unit || (u === "g" && unit === "kg") || (u === "cl" && unit === "L");
  };
  const o = ordered.trim(),
    n = num(perPack);
  if (!o || normalizeLabel(o) === "identique") {
    if (billed.eq(1) && (!left || sameAsBase(left) || (unit !== "pièce" && countedUnit(left) === unit)))
      return { unit, packLabel: null, packSize: null };
    if (billed.eq(1) && unit === "pièce") return { unit, packLabel: null, packSize: null };
    return { unit, packLabel: cap(cleanLabel(left)), packSize: billed.toDecimalPlaces(4).toFixed(4) };
  }
  let size = billed.times(n && n.gt(0) ? n : new D(1));
  // « 1 kg = 16,667 piece » × 1,2 = 20,0004 pièces : un compte de pièces est arrondi à l'entier (écart < 0,5 %).
  if (unit !== "kg" && unit !== "L" && size.gt(1) && size.minus(size.round()).abs().lte(size.times(0.005)))
    size = size.round();
  if (size.eq(1) && ((unit !== "kg" && unit !== "L") || sameAsBase(o)))
    return { unit, packLabel: null, packSize: null };
  return { unit, packLabel: cap(cleanLabel(o)), packSize: size.toDecimalPlaces(4).toFixed(4) };
}

/** Familles du fichier ramenées aux familles d'ALTAIR quand elles se correspondent (« Viandes & volailles » → « Viandes et volailles »). */
export const fileFamily = (f: string) => {
  const t = f
    .slice(0, 200)
    .replace(/\s*&\s*/g, " et ")
    .replace(/\s+/g, " ")
    .trim();
  return t ? cap(t).slice(0, 60) : null;
};

/** Export « références fournisseurs » : une ligne par référence, rattachée à un « Produit associé ». */
export function articlesFromReferences(table: string[][]): ArticleCandidate[] {
  const hi = table.findIndex(
    (r) =>
      r.some((c) => normalizeLabel(c) === "produit associe") &&
      r.some((c) => normalizeLabel(c) === "reference fournisseur"),
  );
  if (hi < 0) return [];
  const h = headerIndex(table[hi]!);
  const cRef = h("Référence fournisseur"),
    cPrice = h("Prix HT"),
    cSup = h("Fournisseur"),
    cCond = h("Conditionnement"),
    cStatus = h("Statut"),
    cProduct = h("Produit associé"),
    cOrdered = h("Conditionnement commandé"),
    cPer = h("Unités par conditionnement"),
    cCode = h("Code article");
  if (cPrice < 0 || cSup < 0 || cProduct < 0) return [];
  const vat = vatByRow(table, hi, h(...VAT_HEADERS));
  const out: ArticleCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const sup = cell(r, cSup),
      price = parseAmountCell(cell(r, cPrice)),
      refText = cell(r, cRef);
    const name = (cell(r, cProduct) || refText.replace(/^[^·]*·\s*/, "")).slice(0, 120);
    if (name.length < 2 || !sup || price === null) continue;
    const status = normalizeLabel(cell(r, cStatus));
    if (status && !["actif", "active", "enabled", "oui"].includes(status)) continue;
    const p =
      readEquivalence(cell(r, cCond), cell(r, cOrdered), cell(r, cPer)) ?? readPackaging(cell(r, cCond), null, name);
    const unitPrice = new D(price);
    const code = cell(r, cCode) || (/^([^·]{1,40}?)\s*·/.exec(refText)?.[1]?.trim() ?? "");
    out.push({
      supplierKey: sup,
      supplierLabel: sup,
      name,
      ref: code.slice(0, 60) || null,
      unit: p.unit,
      unitPriceHt: unitPrice.toDecimalPlaces(6).toFixed(6),
      packLabel: p.packLabel,
      packSize: p.packSize,
      packPriceHt: p.packSize ? unitPrice.times(p.packSize).toDecimalPlaces(6).toFixed(6) : null,
      vat: vat.get(r) ?? null,
    });
  }
  return out;
}

/**
 * Export « produits » : « Produit », « Prix HT » (à l'unité de base), « Fournisseur », « Famille », « Conditionnement » écrit
 * « Colis · 2,80 kg ». Seul, il donne le meilleur prix de chaque produit ; avec l'export des références, il apporte la famille.
 */
export function articlesFromProducts(table: string[][]): ArticleCandidate[] {
  const hi = table.findIndex(
    (r) =>
      r.some((c) => normalizeLabel(c) === "produit") &&
      r.some((c) => normalizeLabel(c) === "conditionnement") &&
      r.some((c) => normalizeLabel(c) === "prix ht"),
  );
  if (hi < 0) return [];
  const h = headerIndex(table[hi]!);
  const cName = h("Produit"),
    cPrice = h("Prix HT"),
    cSup = h("Fournisseur"),
    cFam = h("Famille"),
    cCond = h("Conditionnement");
  if (cSup < 0) return [];
  const vat = vatByRow(table, hi, h(...VAT_HEADERS));
  const out: ArticleCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const name = cell(r, cName).slice(0, 120),
      sup = cell(r, cSup),
      price = parseAmountCell(cell(r, cPrice)),
      family = fileFamily(cell(r, cFam));
    if (name.length < 2 || !sup || price === null) continue;
    const cond = cell(r, cCond);
    const [left, right] = cond.includes("·") ? cond.split("·").map((x) => x.trim()) : [cond, ""];
    let p: UnitPack;
    const b = baseQuantity(right ?? "");
    const drinks =
      /\b(vin|vins|spiritueux|aperitif|aperitifs|liqueur|liqueurs|champagne|biere|bieres|cidre|cidres|eaux|softs|boisson|boissons)\b/.test(
        normalizeLabel(family ?? ""),
      );
    if (b && b.unit === "L" && drinks && /^(bouteille|magnum)$/i.test(normalizeLabel(left ?? "")) && b.qty.lte(3))
      p = { unit: "bouteille", packLabel: null, packSize: null };
    else if (b)
      p = readEquivalence(`1 ${left} = ${right}`, "Identique", "") ?? { unit: b.unit, packLabel: null, packSize: null };
    else if (/^\d+(?:[.,]\d+)?\s+bouteilles?$/i.test(right ?? "")) {
      const n = new D(right!.split(/\s+/)[0]!.replace(",", "."));
      p = n.eq(1)
        ? { unit: "bouteille", packLabel: null, packSize: null }
        : { unit: "bouteille", packLabel: cap(cleanLabel(left ?? "Caisse")), packSize: n.toFixed(4) };
    } else p = readPackaging(left ?? "", null, name);
    out.push({
      supplierKey: sup,
      supplierLabel: sup,
      name,
      ref: null,
      unit: p.unit,
      unitPriceHt: new D(price).toDecimalPlaces(6).toFixed(6),
      packLabel: p.packLabel,
      packSize: p.packSize,
      packPriceHt: p.packSize ? new D(price).times(p.packSize).toDecimalPlaces(6).toFixed(6) : null,
      family,
      vat: vat.get(r) ?? null,
    });
  }
  return out;
}

/**
 * « A/B · 21 h » (commande le jour A pour une livraison le jour B, avant 21 h) → délai 1 jour, heure limite 21:00.
 * A/A = jour même, A/C = 2 jours… « 14 h 30 », « 9h30 », « 23:45 » acceptés.
 */
export function parseOrderRule(raw: string): { leadTimeDays: number | null; orderCutoff: string | null } {
  const t = raw.trim();
  const m = /\b([A-Z])\s*\/\s*([A-Z])\b/i.exec(t);
  const lead = m ? m[2]!.toUpperCase().charCodeAt(0) - m[1]!.toUpperCase().charCodeAt(0) : null;
  // « 24 h avant » : un délai, pas une heure (C12-403).
  const rest = (m ? t.slice(m.index + m[0].length) : t).replace(/\d{1,3}\s*h(?:eures?)?\s+avant\b/i, " avant");
  // « 24 h avant 10 h » : l'heure limite est celle qui suit « avant », pas le délai (C12-403).
  const hour = /(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i;
  const h = hour.exec(rest.replace(/^.*\bavant\b/i, "")) ?? hour.exec(rest);
  const hh = h ? Number(h[1]) : NaN,
    mm = h?.[2] ? Number(h[2]) : 0;
  return {
    leadTimeDays: lead !== null && lead >= 0 && lead <= 60 ? lead : null,
    orderCutoff:
      // « 24 h » : jusqu'à la fin du jour. Lue « 00:00 », la limite était toujours passée (audit 24/12).
      h && hh === 24 && mm === 0
        ? "23:59"
        : h && hh >= 0 && hh < 24 && mm < 60
          ? `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
          : null,
  };
}

/** « 150,00 € HT » → 150.00 ; « 350,00 € HT · 10 boîtes » → 350.00 + reste ; « 30 kg », « 2 fûts » → texte seul ; « Sans franco », « — » → rien. */
export function parseFranco(raw: string): { minOrderHt: string | null; text: string | null } {
  const t = raw.trim().slice(0, 200);
  if (!t || /^(sans( franco)?|aucun|non|-|—|–)$/i.test(t)) return { minOrderHt: null, text: null };
  // « Franco 150 € », « dès 150 euros », « 150 EUR H.T. mini » : la même somme, écrite avec des mots (C03-366).
  const plain = t
    .replace(/^(?:franco|minimum|mini|min)\b\.?\s*(?:de\s+(?:port\s+)?)?:?\s*(?=\D{0,12}\d)/i, "")
    .replace(/^(?:dès|à partir de|a partir de)\s+(?=\d)/i, "")
    .replace(/\s+(?:minimum|mini|min)\.?$/i, "")
    .replace(/\bh\.\s?t\.?(?![a-z])/i, "HT")
    .replace(/^(?:€|euros?|eur)\s*(\d[\d\s.,]*)$/i, "$1 €")
    .replace(/(\d)\s*(?:euros?|eur)\b/i, "$1 €");
  // Un nombre seul dans la colonne « Franco » (cas courant dans Excel) est en euros.
  const m = /^(\d[\d\s\u00a0\u202f.]*(?:,\d{1,2})?)\s*(?:€\s*(?:HT)?\s*(?:[·\-–—,;]\s*(.*))?|HT)?$/i.exec(plain);
  if (m) {
    // « 1.500 € » : le point sépare les milliers.
    const n = m[1]!.trim();
    const v = amount(/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(n) ? n.replace(/\./g, "") : n);
    return { minOrderHt: v && new D(v).gt(0) ? v : null, text: m[2]?.trim() || null };
  }
  return { minOrderHt: null, text: t };
}

/** « 24 bouteilles », « 100 L » : un franco qu'ALTAIR sait suivre ; null pour des cartons ou deux règles à la fois. */
export function francoInText(text: string | null | undefined): { quantity: string; unit: "bouteille" | "L" } | null {
  const m = /^(?:franco|minimum|mini|min)?\s*:?\s*(\d{1,5}) ?([a-zà-ÿ]+)\.?$/i.exec((text ?? "").trim());
  const unit = m && Number(m[1]) > 0 ? readFileUnit(m[2])?.unit : null;
  return unit === "bouteille" || unit === "L" ? { quantity: m![1]!, unit } : null;
}

/** Case d'un jour cochée (« x », « oui », « 1 »). */
const ticks = (v: string) => !!v && !/^(non|no|-|—|0|false)$/i.test(v);

const PLANNING_DAYS = [
  ["lun", "lundi"],
  ["mar", "mardi"],
  ["mer", "mercredi"],
  ["jeu", "jeudi"],
  ["ven", "vendredi"],
  ["sam", "samedi"],
  ["dim", "dimanche"],
] as const;

/**
 * Planning fournisseurs (v0.225) : une ligne par fournisseur, colonnes Fournisseur | Commande (« A/B · 21 h ») | Franco |
 * Cas particulier | Lun … Dim (case remplie = jour de livraison), avec en option Groupe (Cuisine, Boisson, Divers) et Famille.
 */
export function suppliersFromPlanning(table: string[][]): SupplierCandidate[] {
  const hi = table.findIndex((r) => {
    const h = headerIndex(r);
    return h("Fournisseur") >= 0 && h("Commande") >= 0 && h("Lun", "Lundi") >= 0;
  });
  if (hi < 0) return [];
  const h = headerIndex(table[hi]!);
  const cName = h("Fournisseur"),
    cRule = h("Commande"),
    cFranco = h("Franco"),
    cNote = h("Cas particulier", "Remarque", "Commentaire");
  const cGroup = h("Groupe", "Section", "Pôle"),
    cFam = h("Famille");
  const cDays = PLANNING_DAYS.map((names) => h(...names));
  const out: SupplierCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const full = cell(r, cName);
    if (!full) continue;
    const split = splitFamily(full);
    const family = cell(r, cFam) || split.family;
    const group = normalizeLabel(cell(r, cGroup));
    const rule = parseOrderRule(cell(r, cRule));
    const franco = parseFranco(cell(r, cFranco));
    const note =
      [
        franco.text ? (/^franco/i.test(franco.text) ? franco.text : `Franco : ${franco.text}`) : null,
        cell(r, cNote) || null,
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 300) || null;
    const deliveryDays = cDays.flatMap((c, i) => (ticks(cell(r, c)) ? [i + 1] : []));
    const cat = group.startsWith("boisson")
      ? "beverage"
      : group.startsWith("divers")
        ? categoryOfFamily(family) === "food"
          ? "other"
          : categoryOfFamily(family)
        : group.startsWith("cuisine")
          ? "food"
          : categoryOfFamily(family);
    out.push({
      key: full,
      name: split.name,
      family: family || null,
      defaultCategory: cat,
      orderEmails: [],
      email: null,
      contactName: null,
      phone: null,
      siret: null,
      addressLine: null,
      postalCode: null,
      city: null,
      minOrderHt: franco.minOrderHt,
      deliveryFeeHt: null,
      feeWaivedAtMinimum: false,
      customerRef: null,
      planning: { ...rule, deliveryDays, minOrderHt: franco.minOrderHt, orderNote: note },
    });
  }
  return out;
}

export interface CatalogueFile {
  suppliers: SupplierCandidate[];
  articles: ArticleCandidate[];
}

/** Place du premier élément pour chaque clé : un fichier de milliers de fournisseurs n'est pas reparcouru à chaque ligne. */
function firstOf<T>(list: readonly T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  list.forEach((x, i) => {
    const k = key(x);
    if (!m.has(k)) m.set(k, i);
  });
  return m;
}
const fullName = (s: { family: string | null; name: string }) => `${s.family ? `${s.family} - ` : ""}${s.name}`;

/** Lit un ou deux fichiers déposés : fournisseurs, articles, ou les deux, dans n'importe quel ordre. */
export function readCatalogueFiles(files: { name: string; bytes: Uint8Array }[]): CatalogueFile {
  const suppliers: SupplierCandidate[] = [],
    articles: ArticleCandidate[] = [],
    references: ArticleCandidate[] = [],
    products: ArticleCandidate[] = [],
    planning: SupplierCandidate[] = [];
  for (const f of files) {
    const sheets: Sheet[] = /\.xlsx$/i.test(f.name)
      ? readSheets(f.bytes)
      : [{ name: "", rows: readTable(f.name, f.bytes) }];
    const wb = suppliersFromWorkbook(sheets);
    if (wb) {
      suppliers.push(...wb);
      continue;
    }
    const rows = sheets[0]?.rows ?? [];
    const plan = sheets.flatMap((sh) => suppliersFromPlanning(sh.rows));
    if (plan.length) {
      planning.push(...plan);
      continue;
    }
    if (isAltairExport(rows)) {
      articles.push(...articlesFromPlainTable(rows));
      continue;
    }
    const refs = articlesFromReferences(rows);
    if (refs.length) {
      references.push(...refs);
      continue;
    }
    const prods = articlesFromProducts(rows);
    if (prods.length) {
      products.push(...prods);
      continue;
    }
    const arts = articlesFromTable(rows);
    if (arts.length) {
      articles.push(...arts);
      continue;
    }
    // Un tableau tenu à la main, ou un classeur avec une feuille de fournisseurs et une feuille d'articles (CMD-384).
    const plain = sheets.map((sh) => articlesFromPlainTable(sh.rows));
    if (plain.some((x) => x.length)) {
      articles.push(...plain.flat());
      for (const [i, sh] of sheets.entries())
        if (!plain[i]!.length && sh.rows.slice(0, 15).some((r) => headerIndex(r)(...ARTICLE_SUPPLIER) >= 0))
          suppliers.push(...suppliersFromTable(sh.rows));
      continue;
    }
    suppliers.push(...suppliersFromTable(sheets[0]?.rows ?? []));
  }
  // Export des références : une ligne par référence (le plus précis) ; l'export des produits apporte alors la famille.
  // Export des produits seul : un prix par produit (son fournisseur le moins cher).
  if (references.length) {
    const fam = new Map(products.map((p) => [cleNom(p.name), p.family ?? null]));
    articles.push(...references.map((a) => ({ ...a, family: fam.get(cleNom(a.name)) ?? null })));
  } else articles.push(...products);
  // Planning : rattaché au fournisseur de même nom (avec ou sans famille), sinon fournisseur à part.
  const byName = firstOf(suppliers, (s) => cleNom(s.name)),
    byKey = firstOf(suppliers, (s) => cleNom(s.key));
  for (const p of planning) {
    const at = Math.min(byName.get(cleNom(p.name)) ?? Infinity, byKey.get(cleNom(p.key)) ?? Infinity);
    const same = suppliers[at];
    if (same) {
      same.planning = p.planning;
      same.family ??= p.family;
      // Le planning est plus récent que l'export : son franco l'emporte (« Sans franco » efface le minimum).
      if (p.planning?.minOrderHt || !/^franco/i.test(p.planning?.orderNote ?? ""))
        same.minOrderHt = p.planning?.minOrderHt ?? null;
    } else {
      byName.set(cleNom(p.name), suppliers.length);
      byKey.set(cleNom(p.key), suppliers.length);
      suppliers.push(p);
    }
  }
  // Articles dont le fournisseur n'est pas dans le fichier des fournisseurs : fournisseur créé d'après son nom.
  const keys = firstOf(suppliers, (s) => s.key);
  const fullNames = firstOf(suppliers, fullName);
  for (const a of articles) {
    if (keys.has(a.supplierKey)) continue;
    const bySameName =
      suppliers[Math.min(keys.get(a.supplierLabel) ?? Infinity, fullNames.get(a.supplierLabel) ?? Infinity)];
    if (bySameName) {
      a.supplierKey = bySameName.key;
      continue;
    }
    const { family, name } = splitFamily(a.supplierLabel);
    const label = fullName({ family, name });
    keys.set(a.supplierKey, suppliers.length);
    if (!fullNames.has(label)) fullNames.set(label, suppliers.length);
    suppliers.push({
      key: a.supplierKey,
      name,
      family,
      defaultCategory: categoryOfFamily(family),
      orderEmails: [],
      email: null,
      contactName: null,
      phone: null,
      siret: null,
      addressLine: null,
      postalCode: null,
      city: null,
      minOrderHt: null,
      deliveryFeeHt: null,
      feeWaivedAtMinimum: false,
      customerRef: null,
    });
  }
  return { suppliers, articles };
}
