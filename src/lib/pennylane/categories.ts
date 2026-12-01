/**
 * Catégories Pennylane → postes ALTAIR (v0.139, FINANCIAL_RULES.md §22, FIN-PENNY-001 à 003). Fonctions pures.
 *
 * Documentation lue le 01/12/2026 (pennylane.readme.io, API v2) :
 * - GET /supplier_invoices/{id}/categories et GET /transactions/{id}/categories → `items` : `id`, `label`, `weight`
 *   (chaîne décimale, part de la pièce), `category_group` {`id`}, `analytical_code`, `ledger_account` ;
 * - les transactions de GET /transactions embarquent `categories` (mêmes champs sans `ledger_account`) ; les factures
 *   fournisseurs ne donnent qu'une URL (`categories.url`), d'où une lecture par facture.
 * Aucun appel réel n'a encore été fait (jeton du Soleil d'Or à venir) : lecture tolérante, pièce brute conservée.
 */
import { D, Money, allocate, EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/finance";

export interface PennylaneCategoryLink { id: string; label: string; weight: string | null; groupId: string | null }

/** Cible d'une catégorie Pennylane : un poste de charges ALTAIR, ou « ignorer » (encaissement, TVA, virement interne…). */
export type CategoryTarget = ExpenseCategory | "ignore";
export const CATEGORY_TARGETS: { code: CategoryTarget; label: string }[] = [
  ...EXPENSE_CATEGORIES.map((c) => ({ code: c.code as CategoryTarget, label: c.label })),
  { code: "ignore", label: "Ne pas compter dans le résultat (encaissement, TVA, virement interne, emprunt…)" },
];
export const isCategoryTarget = (v: unknown): v is CategoryTarget => CATEGORY_TARGETS.some((t) => t.code === v);

const text = (v: unknown, max = 200) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) || null : null);

/** Lecture tolérante d'une liste de catégories (items d'un endpoint ou tableau embarqué). */
export function parseCategoryLinks(items: unknown): PennylaneCategoryLink[] {
  if (!Array.isArray(items)) return [];
  const out: PennylaneCategoryLink[] = [];
  for (const o of items) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const id = text(r.id, 60);
    const label = text(r.label ?? r.name);
    if (!id || !label) continue;
    let weight = text(r.weight, 30);
    if (weight !== null) { try { const w = new D(weight.replace(",", ".")); weight = w.isNegative() ? null : w.toString(); } catch { weight = null; } }
    const g = r.category_group as Record<string, unknown> | undefined;
    out.push({ id, label, weight, groupId: g && typeof g === "object" ? text(g.id, 60) : null });
  }
  return out;
}

/** Catégories embarquées dans une transaction (GET /transactions) ; null si absentes. */
export function embeddedCategories(raw: Record<string, unknown>): PennylaneCategoryLink[] | null {
  return Array.isArray(raw.categories) ? parseCategoryLinks(raw.categories) : null;
}

/** Clé de rapprochement d'un libellé : minuscules, sans accents ni ponctuation. */
export function categoryKey(label: string): string {
  return label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** « Non catégorisé » ou équivalent : jamais rangé automatiquement, toujours signalé. */
export function isUncategorized(label: string): boolean {
  return /^(non categorise|a categoriser|sans categorie|uncategori[sz]ed|divers a classer|attente)/.test(categoryKey(label));
}

/** Règles de correspondance par nom (premier motif trouvé), à partir des catégories courantes en restauration. */
const RULES: { re: RegExp; target: CategoryTarget }[] = [
  { re: /\b(boisson|beverage|vin|vins|biere|alcool|spiritueux|cave|soft|cafe the)\b/, target: "beverage" },
  { re: /\b(food|aliment|alimentaire|nourriture|matiere premiere|matieres premieres|marchandise|marchandises|viande|poisson|legume|fruits?|epicerie|cremerie|boucherie|primeur)/, target: "food" },
  { re: /\b(rh|salaire|salaires|paie|personnel|urssaf|cotisation|cotisations|charges sociales|interim|mutuelle|prevoyance|retraite)\b/, target: "payroll" },
  { re: /\b(loyer|loyers|bail|charges locatives|copropriete)\b/, target: "rent" },
  { re: /\b(energie|electricite|gaz|eau|edf|engie|chauffage)\b/, target: "energy" },
  { re: /\b(assurance|assurances)\b/, target: "insurance" },
  { re: /\b(logiciel|logiciels|abonnement|abonnements|ptt|telecom|telephone|internet|saas|informatique|licence)\b/, target: "telecom_software" },
  { re: /\b(maintenance|entretien|reparation|nettoyage|menage|petit materiel|consommable|consommables|blanchisserie|hygiene)\b/, target: "cleaning_maintenance" },
  { re: /\b(comptable|comptabilite|expert comptable|juridique|avocat|honoraire|honoraires|prestataire|prestataires|conseil|notaire)\b/, target: "fees" },
  { re: /\b(uber ?eats|deliveroo|just ?eat|thefork|the fork|lafourchette|zenchef|opentable|plateforme|plateformes|livraison commission)\b/, target: "platform_commissions" },
  { re: /\b(franchise|franchiseur|redevance|redevances|royalties|royalty|droit d entree)\b/, target: "franchise_royalties" },
  { re: /\b(frais bancaires|banque|commission|commissions|tpe|terminal de paiement|agios)\b/, target: "bank_fees" },
  { re: /\b(marketing|publicite|communication|pub|reseaux sociaux|imprimerie)\b/, target: "marketing" },
  { re: /\b(impot|impots|taxe|taxes|cfe|cvae)\b/, target: "taxes" },
  { re: /\b(amende|amendes|penalite|penalites|divers|autre|autres)\b/, target: "other" },
  { re: /\b(vente|ventes|chiffre d affaires|encaissement|recette|recettes|tva|virement interne|apport|emprunt|remboursement|capital|dividende|caisse)\b/, target: "ignore" },
];

/** Poste ALTAIR proposé pour un libellé Pennylane ; null si aucun motif ne correspond (à ranger à la main). */
export function suggestTarget(label: string): CategoryTarget | null {
  if (isUncategorized(label)) return null;
  const k = categoryKey(label);
  return RULES.find((r) => r.re.test(k))?.target ?? null;
}

/** Montant HT d'une facture fournisseur Pennylane (champs v2 tolérants) ; null si introuvable (jamais le TTC à la place). */
export function supplierInvoiceHt(raw: Record<string, unknown>): string | null {
  const read = (k: string) => { const v = raw[k]; if (typeof v !== "string" && typeof v !== "number") return null; try { return Money.of(String(v)); } catch { return null; } };
  const before = read("currency_amount_before_tax") ?? read("amount_before_tax") ?? read("amount_without_tax");
  if (before) return before.toFixed();
  const total = read("amount") ?? read("currency_amount");
  const tax = read("currency_tax") ?? read("tax");
  return total && tax ? total.sub(tax).toFixed() : null;
}

export interface MappingRow { key: string; target: CategoryTarget | null }

export interface CategorizedPart { target: CategoryTarget; amountHt: Money; label: string }
export interface UncategorizedPart { amountHt: Money; label: string; reason: "uncategorized" | "unmapped" | "no_category" }

/**
 * Ventile le HT d'une pièce entre ses catégories au prorata des poids (plus fort reste, au centime). Poids absents :
 * parts égales. Une catégorie « Non catégorisé », sans correspondance, ou une pièce sans catégorie part en « à ranger ».
 */
export function splitByCategories(amountHt: Money, links: readonly PennylaneCategoryLink[], mapping: ReadonlyMap<string, CategoryTarget | null>): { parts: CategorizedPart[]; unsorted: UncategorizedPart[] } {
  if (!links.length) return { parts: [], unsorted: [{ amountHt, label: "Aucune catégorie", reason: "no_category" }] };
  const weights = links.map((l) => (l.weight ? new D(l.weight) : new D(1)));
  const shares = weights.some((w) => !w.isZero()) ? allocate(amountHt, weights) : allocate(amountHt, links.map(() => 1));
  const parts: CategorizedPart[] = [], unsorted: UncategorizedPart[] = [];
  links.forEach((l, i) => {
    const share = shares[i]!;
    if (share.isZero()) return;
    if (isUncategorized(l.label)) { unsorted.push({ amountHt: share, label: l.label, reason: "uncategorized" }); return; }
    const key = categoryKey(l.label);
    const target = mapping.has(key) ? mapping.get(key)! : suggestTarget(l.label);
    if (!target) unsorted.push({ amountHt: share, label: l.label, reason: "unmapped" });
    else parts.push({ target, amountHt: share, label: l.label });
  });
  return { parts, unsorted };
}

/* ───────────── Charges du résultat (FIN-PENNY-002) ───────────── */

export interface PennylaneInvoiceInput {
  id: string;
  establishmentId: string;
  date: string;
  number: string | null;
  thirdParty: string | null;
  raw: Record<string, unknown>;
  categories: readonly PennylaneCategoryLink[] | null;
}

export interface PennylaneChargeLine {
  id: string;
  recordId: string;
  establishmentId: string;
  category: ExpenseCategory;
  date: string;
  /** Période imputée : jour de la facture (marchandises) ou mois civil de la facture (autres charges : loyer, énergie…). */
  periodStart: string;
  periodEnd: string;
  amountHt: string;
  label: string;
  supplier: string | null;
}

const monthOf = (d: string) => {
  const [y, m] = d.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { periodStart: `${d.slice(0, 7)}-01`, periodEnd: `${d.slice(0, 7)}-${String(last).padStart(2, "0")}` };
};

export interface PennylaneSkipped { recordId: string; establishmentId: string; date: string; amountHt: string; label: string; reason: "uncategorized" | "unmapped" | "no_category" | "no_ht" | "payroll" | "altair_purchases" | "ignored" }

/**
 * Factures fournisseurs Pennylane catégorisées → charges HT par poste ALTAIR, datées du jour de la facture.
 * - « ignorer » : rien ; « Non catégorisé », sans correspondance, sans catégorie lue ou sans HT : signalé, non compté.
 * - Personnel (« payroll ») : signalé, non compté (la masse salariale vient du planning, des pointages et des contrats).
 * - Un poste pour lequel l'établissement a déjà des factures d'achat ALTAIR (ou des inventaires pour les marchandises)
 *   dans la fenêtre : non compté (mêmes factures, jamais deux fois).
 */
export function pennylaneChargeLines(input: {
  invoices: readonly PennylaneInvoiceInput[];
  mapping: ReadonlyMap<string, CategoryTarget | null>;
  /** « établissement|catégorie » ayant des factures d'achat ALTAIR dans la fenêtre. */
  altairPurchaseKeys: ReadonlySet<string>;
  /** Établissements dont le coût des marchandises vient des inventaires. */
  inventoryEstablishments: ReadonlySet<string>;
}): { lines: PennylaneChargeLine[]; skipped: PennylaneSkipped[] } {
  const lines: PennylaneChargeLine[] = [], skipped: PennylaneSkipped[] = [];
  for (const inv of input.invoices) {
    const ht = supplierInvoiceHt(inv.raw);
    const base = { recordId: inv.id, establishmentId: inv.establishmentId, date: inv.date };
    if (!ht) { skipped.push({ ...base, amountHt: "0", label: inv.number ?? "Facture", reason: "no_ht" }); continue; }
    if (inv.categories === null) { skipped.push({ ...base, amountHt: ht, label: "Catégories pas encore lues", reason: "no_category" }); continue; }
    const { parts, unsorted } = splitByCategories(Money.of(ht), inv.categories, input.mapping);
    for (const u of unsorted) skipped.push({ ...base, amountHt: u.amountHt.toFixed(), label: u.label, reason: u.reason });
    for (const p of parts) {
      const amountHt = p.amountHt.toFixed();
      if (p.target === "ignore") { skipped.push({ ...base, amountHt, label: p.label, reason: "ignored" }); continue; }
      if (p.target === "payroll") { skipped.push({ ...base, amountHt, label: p.label, reason: "payroll" }); continue; }
      const cogs = p.target === "food" || p.target === "beverage";
      if (input.altairPurchaseKeys.has(`${inv.establishmentId}|${p.target}`) || (cogs && input.inventoryEstablishments.has(inv.establishmentId))) {
        skipped.push({ ...base, amountHt, label: p.label, reason: "altair_purchases" }); continue;
      }
      const period = cogs ? { periodStart: inv.date, periodEnd: inv.date } : monthOf(inv.date);
      lines.push({ id: `pennylane:${inv.id}:${p.target}`, recordId: inv.id, establishmentId: inv.establishmentId, category: p.target, date: inv.date, ...period, amountHt, label: p.label, supplier: inv.thirdParty });
    }
  }
  return { lines, skipped };
}

/** Charges saisies à la main remplacées par Pennylane : même établissement, même poste, périodes qui se chevauchent. */
export function replacedByPennylane<T extends { id: string; establishmentId?: string; category: string; periodStart: string; periodEnd: string; source?: string }>(expenses: readonly T[], lines: readonly PennylaneChargeLine[]): { kept: T[]; replaced: T[] } {
  const kept: T[] = [], replaced: T[] = [];
  for (const e of expenses) {
    const manual = e.source === undefined || e.source === "expense";
    const hit = manual && e.category !== "payroll" && lines.some((l) => l.establishmentId === e.establishmentId && l.category === e.category && l.periodStart <= e.periodEnd && l.periodEnd >= e.periodStart);
    (hit ? replaced : kept).push(e);
  }
  return { kept, replaced };
}
