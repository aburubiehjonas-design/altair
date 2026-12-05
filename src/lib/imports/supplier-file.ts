/**
 * Import d'une liste de fournisseurs et de leurs articles (v0.216, demande du porteur : « je t'exporte les fournisseurs…
 * et les articles »). Deux formes reconnues :
 * - un export en plusieurs onglets d'un logiciel d'achats (onglets « Fournisseurs », « Profils », « Sites », « Contacts » ;
 *   articles dans un second fichier : « Nom du fournisseur », « Nom », « Code article », « Prix HT », « Conditionnement de facturation »…) ;
 * - un simple tableau (Excel ou CSV) dont les colonnes sont reconnues par leur titre (nom, e-mail, téléphone, SIRET, adresse…).
 * Rien n'est écrit ici : la lecture produit un aperçu, l'écriture est dans `src/lib/services/supplier-import.ts`.
 */
import { D } from "@/lib/finance";
import { PriceListError, normalizeLabel, parsePriceCell, readTable, readXlsxSheets } from "./price-list";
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
  deliveryFeeHt: string | null;
  /** Frais offerts dès le minimum de commande atteint. */
  feeWaivedAtMinimum: boolean;
  customerRef: string | null;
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
}

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const cell = (r: string[] | undefined, i: number) => (i >= 0 ? (r?.[i] ?? "").trim() : "");
const yes = (v: string) => /^(oui|yes|true|1|vrai)$/i.test(v.trim());
const headerIndex = (header: string[]) => {
  const norm = header.map((h) => normalizeLabel(h));
  return (...names: string[]) => { for (const n of names) { const i = norm.indexOf(normalizeLabel(n)); if (i >= 0) return i; } return -1; };
};
const amount = (raw: string) => { const p = parsePriceCell(raw); return p === null ? null : new D(p).toDecimalPlaces(2).toFixed(2); };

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

const sheetOf = (sheets: Sheet[], ...names: string[]) => sheets.find((s) => names.some((n) => normalizeLabel(s.name) === normalizeLabel(n)));

/** Export en onglets (Fournisseurs / Profils / Sites / Contacts). Le profil rattaché à un site l'emporte, sinon le premier. */
export function suppliersFromWorkbook(sheets: Sheet[]): SupplierCandidate[] | null {
  const main = sheetOf(sheets, "Fournisseurs");
  if (!main || !sheetOf(sheets, "Profils", "Contacts")) return null;
  const [mh = [], ...mrows] = main.rows;
  const mi = headerIndex(mh);
  const cId = mi("Identifiant Fournisseur"), cName = mi("Nom du fournisseur");
  if (cName < 0) return null;
  const profiles = sheetOf(sheets, "Profils"), sites = sheetOf(sheets, "Sites"), contacts = sheetOf(sheets, "Contacts");
  const P = profiles ? { h: headerIndex(profiles.rows[0] ?? []), rows: profiles.rows.slice(1) } : null;
  const S = sites ? { h: headerIndex(sites.rows[0] ?? []), rows: sites.rows.slice(1) } : null;
  const C = contacts ? { h: headerIndex(contacts.rows[0] ?? []), rows: contacts.rows.slice(1) } : null;
  const siteProfiles = new Map<string, string>();
  if (S) for (const r of S.rows) { const p = cell(r, S.h("Identifiant du profil")); if (p) siteProfiles.set(p, cell(r, S.h("Référence client"))); }
  const out: SupplierCandidate[] = [];
  const seen = new Set<string>();
  for (const r of mrows) {
    const full = cell(r, cName);
    if (!full) continue;
    const key = cell(r, cId) || full;
    if (seen.has(key)) continue;
    seen.add(key);
    const { family, name } = splitFamily(full);
    const own = (P?.rows ?? []).filter((p) => (cId >= 0 ? cell(p, P!.h("Identifiant Fournisseur")) === key : cell(p, P!.h("Nom du fournisseur")) === full));
    const profile = own.find((p) => siteProfiles.has(cell(p, P!.h("Identifiant du profil")))) ?? own[0];
    const pid = profile ? cell(profile, P!.h("Identifiant du profil")) : "";
    const ph = P?.h;
    const people = (C?.rows ?? []).filter((c) => (pid ? cell(c, C!.h("Identifiant du profil")) === pid : cell(c, C!.h("Identifiant Fournisseur")) === key));
    const receivesOrders = (c: string[]) => yes(cell(c, C!.h("Reçoit les bons de commande")));
    const mails = (list: string[][]) => [...new Set(list.map((c) => cell(c, C!.h("Adresse mail")).toLowerCase()).filter((m) => EMAIL.test(m)))];
    const orderEmails = mails(people.filter(receivesOrders)).slice(0, 5);
    const first = people.find(receivesOrders) ?? people[0];
    const fee = profile && ph ? amount(cell(profile, ph("Frais de livraison H.T"))) : null;
    out.push({
      key, name, family, defaultCategory: categoryOfFamily(family), orderEmails,
      email: orderEmails[0] ?? mails(people)[0] ?? null,
      contactName: first ? cell(first, C!.h("Nom")) || null : null,
      phone: people.map((c) => cell(c, C!.h("Téléphone"))).find(Boolean)?.slice(0, 30) ?? null,
      siret: null,
      addressLine: profile && ph ? [cell(profile, ph("Adresse")), cell(profile, ph("Complément d'adresse"))].filter(Boolean).join(", ") || null : null,
      postalCode: profile && ph ? cell(profile, ph("Code postal")) || null : null,
      city: profile && ph ? cell(profile, ph("Ville")) || null : null,
      minOrderHt: profile && ph ? amount(cell(profile, ph("Montant minimum de commande H.T"))) : null,
      deliveryFeeHt: fee && new D(fee).gt(0) ? fee : null,
      feeWaivedAtMinimum: profile && ph ? yes(cell(profile, ph("Annuler les frais de livraison si la commande est supérieure au minimum de commande"))) : false,
      customerRef: pid ? siteProfiles.get(pid) || null : null,
    });
  }
  return out;
}

/** Simple tableau : une ligne par fournisseur, colonnes reconnues par leur titre. */
export function suppliersFromTable(table: string[][]): SupplierCandidate[] {
  const hi = table.findIndex((r) => r.some((c) => /^(nom|fournisseur|raison sociale|nom du fournisseur|societe)$/.test(normalizeLabel(c))));
  if (hi < 0) throw new PriceListError("Colonne « Nom » du fournisseur introuvable dans le fichier.");
  const h = headerIndex(table[hi]!);
  const cName = h("Nom du fournisseur", "Fournisseur", "Raison sociale", "Société", "Nom");
  const cMail = h("E-mail des commandes", "Email commandes", "E-mail commande", "E-mail", "Email", "Mail", "Adresse mail", "Courriel");
  const out: SupplierCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const full = cell(r, cName);
    if (!full) continue;
    const { family, name } = splitFamily(full);
    const mails = cell(r, cMail).split(/[\s,;]+/).map((m) => m.toLowerCase()).filter((m) => EMAIL.test(m));
    const siret = cell(r, h("SIRET")).replace(/\s/g, "");
    const cat = cell(r, h("Catégorie", "Famille"));
    out.push({
      key: full, name, family: family ?? (cat || null), defaultCategory: categoryOfFamily(family ?? cat), orderEmails: mails.slice(0, 5), email: mails[0] ?? null,
      contactName: cell(r, h("Contact", "Interlocuteur")) || null, phone: cell(r, h("Téléphone", "Tel", "Tél", "Mobile")).slice(0, 30) || null,
      siret: /^\d{14}$/.test(siret) ? siret : null, addressLine: cell(r, h("Adresse")) || null, postalCode: cell(r, h("Code postal", "CP")) || null,
      city: cell(r, h("Ville")) || null, minOrderHt: amount(cell(r, h("Minimum de commande", "Minimum", "Franco"))),
      deliveryFeeHt: amount(cell(r, h("Frais de livraison", "Frais de port"))), feeWaivedAtMinimum: false, customerRef: cell(r, h("Numéro client", "Référence client", "N° client")) || null,
    });
  }
  return out;
}

/**
 * Conditionnement facturé → unité de stock et contenu. « Kg », « 1 kg » → kg à l'unité ; « Bouteille 70cl » → bouteille ;
 * « Bocal x1,7kg » → bocal de 1,7 kg ; « Boite 800g » → boîte de 0,8 kg ; « Colis x6l » → colis de 6 L ; « Boite » avec une
 * équivalence de 40 → boîte de 40 pièces. Sinon : vendu à l'unité (pièce).
 */
export function readPackaging(label: string, equivalence: string | null, name: string): { unit: string; packLabel: string | null; packSize: string | null } {
  const l = label.trim().replace(/\s+/g, " ");
  const direct = unitFromText(l);
  if (direct && !["colis", "carton", "lot"].includes(direct)) return { unit: direct, packLabel: null, packSize: null };
  // Contenu écrit dans le libellé : « Sac x5kg », « Sac 5kg », « 1 kg », « Boite X 40 sacs », « Colis x6l ».
  const m = /^(.*?)\s*(?:x\s*)?(\d+(?:[.,]\d+)?)\s*([a-zA-Zéèè]+)?\s*$/i.exec(l);
  if (m) {
    const word = (m[1] ?? "").replace(/\s*x$/i, "").trim();
    let qty = new D(m[2]!.replace(",", "."));
    const raw = normalizeLabel(m[3] ?? "");
    let unit = unitFromText(raw) ?? (/^(sac|sacs|sachet|sachets|piece|pieces|unite|unites|portion|portions|tranche|tranches)$/.test(raw) || !raw ? "pièce" : null);
    if (raw === "ml") { unit = "L"; qty = qty.div(1000); }
    if (unit === "g") { unit = "kg"; qty = qty.div(1000); }
    if (unit === "cl") { unit = "L"; qty = qty.div(100); }
    if (unit && qty.gt(0)) {
      if (unit === "colis" || unit === "carton") unit = "pièce";
      const wordUnit = unitFromText(word);
      // « Bouteille 70cl » : on compte des bouteilles ; « 1 kg », « Piece x1 » : l'unité seule.
      if (wordUnit === "bouteille") return { unit: "bouteille", packLabel: null, packSize: null };
      if (qty.eq(1) && (!word || wordUnit === unit || (wordUnit === "pièce" && unit === "pièce"))) return { unit, packLabel: null, packSize: null };
      if (qty.eq(1) && !wordUnit) return { unit, packLabel: null, packSize: null };
      return { unit, packLabel: (word || "Colis").slice(0, 40), packSize: qty.toDecimalPlaces(4).toFixed(4) };
    }
  }
  // Seule l'équivalence est connue : un nombre entier (> 1) de pièces par conditionnement.
  const eq = equivalence ? parsePriceCell(equivalence) : null;
  if (eq && new D(eq).gt(1) && new D(eq).isInteger()) {
    return { unit: "pièce", packLabel: (l || "Colis").slice(0, 40), packSize: new D(eq).toFixed(4) };
  }
  return { unit: direct ?? (normalizeLabel(l) === "litre" ? "L" : "pièce"), packLabel: null, packSize: null };
}

/** Articles (un fichier, une ligne par article et par fournisseur). Seules les lignes actives sont gardées. */
export function articlesFromTable(table: string[][]): ArticleCandidate[] {
  const hi = table.findIndex((r) => r.some((c) => normalizeLabel(c) === "prix ht") && r.some((c) => /^(nom|designation|article|libelle)$/.test(normalizeLabel(c))));
  if (hi < 0) return [];
  const h = headerIndex(table[hi]!);
  const cSupId = h("Identifiant du fournisseur", "Identifiant Fournisseur"), cSup = h("Nom du fournisseur", "Fournisseur");
  const cName = h("Nom", "Désignation", "Article", "Libellé"), cRef = h("Code article", "Référence", "Ref"), cPrice = h("Prix HT");
  const cPack = h("Conditionnement de facturation", "Conditionnement", "Unité"), cEq = h("Équivalence avec l'unité de stockage"), cStatus = h("Statut");
  if (cSup < 0 || cName < 0 || cPrice < 0) return [];
  const out: ArticleCandidate[] = [];
  for (const r of table.slice(hi + 1)) {
    const name = cell(r, cName).slice(0, 120), sup = cell(r, cSup), price = parsePriceCell(cell(r, cPrice));
    if (name.length < 2 || !sup || price === null) continue;
    const status = normalizeLabel(cell(r, cStatus));
    if (status && !["enabled", "actif", "active", "oui"].includes(status)) continue;
    const p = readPackaging(cell(r, cPack), cell(r, cEq) || null, name);
    const unitPrice = p.packSize ? new D(price).div(p.packSize) : new D(price);
    out.push({
      supplierKey: cell(r, cSupId) || sup, supplierLabel: sup, name, ref: cell(r, cRef).slice(0, 60) || null, unit: p.unit,
      unitPriceHt: unitPrice.toDecimalPlaces(6).toFixed(6), packLabel: p.packLabel, packSize: p.packSize, packPriceHt: p.packSize ? new D(price).toDecimalPlaces(6).toFixed(6) : null,
    });
  }
  return out;
}

export interface CatalogueFile { suppliers: SupplierCandidate[]; articles: ArticleCandidate[] }

/** Lit un ou deux fichiers déposés : fournisseurs, articles, ou les deux, dans n'importe quel ordre. */
export function readCatalogueFiles(files: { name: string; bytes: Uint8Array }[]): CatalogueFile {
  const suppliers: SupplierCandidate[] = [], articles: ArticleCandidate[] = [];
  for (const f of files) {
    const sheets: Sheet[] = /\.xlsx$/i.test(f.name) ? readXlsxSheets(f.bytes) : [{ name: "", rows: readTable(f.name, f.bytes) }];
    const wb = suppliersFromWorkbook(sheets);
    if (wb) { suppliers.push(...wb); continue; }
    const arts = articlesFromTable(sheets[0]?.rows ?? []);
    if (arts.length) { articles.push(...arts); continue; }
    suppliers.push(...suppliersFromTable(sheets[0]?.rows ?? []));
  }
  // Articles dont le fournisseur n'est pas dans le fichier des fournisseurs : fournisseur créé d'après son nom.
  const keys = new Set(suppliers.map((s) => s.key));
  for (const a of articles) {
    if (keys.has(a.supplierKey)) continue;
    const bySameName = suppliers.find((s) => s.key === a.supplierLabel || `${s.family ? `${s.family} - ` : ""}${s.name}` === a.supplierLabel);
    if (bySameName) { a.supplierKey = bySameName.key; continue; }
    const { family, name } = splitFamily(a.supplierLabel);
    suppliers.push({ key: a.supplierKey, name, family, defaultCategory: categoryOfFamily(family), orderEmails: [], email: null, contactName: null, phone: null, siret: null,
      addressLine: null, postalCode: null, city: null, minOrderHt: null, deliveryFeeHt: null, feeWaivedAtMinimum: false, customerRef: null });
    keys.add(a.supplierKey);
  }
  return { suppliers, articles };
}
