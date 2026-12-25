/** Brouillons des grands formulaires Achats gardés sur l'appareil : facture ou avoir à recopier, bon de commande en cours. */
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown) => (typeof v === "string" ? v : "");
const parsed = (raw: string | null): Record<string, unknown> | null => {
  if (!raw) return null;
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
};

export interface InvoiceDraftLine {
  label: string;
  category: string;
  quantity: string;
  unit: string;
  unitPriceHt: string;
  vatRate: string;
  trackPrice: boolean;
}
export interface InvoiceDraft {
  supplierId: string;
  head: Record<string, string>;
  lines: InvoiceDraftLine[];
}

/**
 * Un brouillon par personne et par société : jamais montré à la personne suivante sur une tablette partagée.
 * `source` : commande ou demande d'avoir dont les lignes viennent, chacune a le sien.
 */
export const invoiceDraftKey = (organizationId: string, userId: string, source?: string) =>
  `altair.facture.${organizationId}.${userId}${source ? `.${source}` : ""}`;

/** Vrai dès qu'il y a quelque chose à perdre : un numéro, une désignation ou un prix. */
export const invoiceDraftWorthKeeping = (d: InvoiceDraft) =>
  !!d.head.invoiceNumber?.trim() || d.lines.some((l) => l.label.trim() || l.unitPriceHt.trim());

/** Relit un brouillon ; null s'il est illisible ou vide. Un fournisseur ou un établissement devenu inconnu est à rechoisir. */
export function parseInvoiceDraft(
  raw: string | null,
  known: { suppliers: ReadonlySet<string>; establishments: ReadonlySet<string>; fields: readonly string[] },
): InvoiceDraft | null {
  const d = parsed(raw);
  if (!d) return null;
  const h = record(d.head);
  const supplierId = text(d.supplierId);
  const out: InvoiceDraft = {
    supplierId: known.suppliers.has(supplierId) ? supplierId : "",
    head: Object.fromEntries(
      known.fields
        .filter((k) => typeof h[k] === "string" && (k !== "establishmentId" || known.establishments.has(text(h[k]))))
        .map((k) => [k, text(h[k])]),
    ),
    lines: (Array.isArray(d.lines) ? d.lines : []).map(record).map((l) => ({
      label: text(l.label),
      category: text(l.category) || "food",
      quantity: text(l.quantity),
      unit: text(l.unit) || "kg",
      unitPriceHt: text(l.unitPriceHt),
      vatRate: text(l.vatRate) || "0.20",
      trackPrice: l.trackPrice !== false,
    })),
  };
  return out.lines.length && invoiceDraftWorthKeeping(out) ? out : null;
}

export interface OrderDraft {
  /** Bon enregistré au moment de la saisie : si quelqu'un l'a changé depuis, le brouillon de l'appareil n'est plus proposé. */
  base: string;
  head: { expectedDate: string; comment: string };
  values: Record<string, { amount: string; price: string }>;
  /** Unité et colis de chaque produit saisi : « 3 à 90 € » le fût ne se reprend pas en litres. */
  units?: Record<string, string>;
}
export const orderDraftKey = (orderId: string, userId: string) => `altair.bon.${orderId}.${userId}`;

/** Relit la saisie d'un bon ; null si elle est illisible, faite sur une autre version du bon, ou sans produit connu. */
export function parseOrderDraft(
  raw: string | null,
  base: string,
  /** Unité actuelle du produit sur ce bon ; null = produit inconnu. */
  unitOf: (itemId: string) => string | null,
): Omit<OrderDraft, "base" | "units"> | null {
  const d = parsed(raw);
  if (!d || d.base !== base) return null;
  const h = record(d.head);
  const values: OrderDraft["values"] = {};
  const units = record(d.units);
  for (const [id, v] of Object.entries(record(d.values)))
    if (unitOf(id) !== null && (units[id] === undefined || units[id] === unitOf(id)))
      values[id] = { amount: text(record(v).amount), price: text(record(v).price) };
  return { head: { expectedDate: text(h.expectedDate), comment: text(h.comment) }, values };
}

/** Clé de la saisie d'une demande d'avoir ou d'une commande récurrente : par personne, par société et par fiche. */
export const listDraftKey = (kind: "avoir" | "recurrente", organizationId: string, userId: string, source: string) =>
  `altair.${kind}.${organizationId}.${userId}.${source}`;

/** Valeur gardée, si la page propose toujours la même chose qu'au moment de la saisie. */
const sameBase = (raw: string | null, base: string) => {
  const d = parsed(raw);
  return d && d.base === base ? record(d.value) : null;
};
const texts = <K extends string>(v: unknown, keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, text(record(v)[k])])) as Record<K, string>;
const list = (v: unknown) => (Array.isArray(v) ? v : []);

export interface CreditDraft {
  head: { establishmentId: string; supplierId: string; requestDate: string; comment: string };
  removeFromStock: boolean;
  lines: {
    itemId: string | null;
    label: string;
    unit: string;
    category: string;
    reason: string;
    quantity: string;
    unitPriceHt: string;
    note: string;
    expectedUnitPriceHt: string;
    deliveredUnitPriceHt: string;
  }[];
}
export function parseCreditDraft(raw: string | null, base: string): CreditDraft | null {
  const v = sameBase(raw, base);
  if (!v) return null;
  return {
    head: texts(v.head, ["establishmentId", "supplierId", "requestDate", "comment"]),
    removeFromStock: v.removeFromStock === true,
    lines: list(v.lines).map((l) => ({
      itemId: text(record(l).itemId) || null,
      ...texts(l, [
        "label",
        "unit",
        "category",
        "reason",
        "quantity",
        "unitPriceHt",
        "note",
        "expectedUnitPriceHt",
        "deliveredUnitPriceHt",
      ]),
    })),
  };
}

export interface TemplateDraft {
  head: { establishmentId: string; supplierId: string; name: string };
  days: number[];
  lines: { itemId: string; amount: string }[];
}
export function parseTemplateDraft(raw: string | null, base: string): TemplateDraft | null {
  const v = sameBase(raw, base);
  if (!v) return null;
  return {
    head: texts(v.head, ["establishmentId", "supplierId", "name"]),
    days: list(v.days).filter((d): d is number => typeof d === "number"),
    lines: list(v.lines).map((l) => texts(l, ["itemId", "amount"])),
  };
}
