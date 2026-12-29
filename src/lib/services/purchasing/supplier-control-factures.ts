/** Rapprochement d'une commande avec sa facture lue dans Pennylane. */
import { memoize, oncePerPair } from "@/lib/cache/memo";
import { souffleur } from "@/lib/web/souffleur";
import { effectiveLines } from "@/lib/pennylane/invoice-file";
import { and, eq, inArray, gte, lte, sql, isNull, ne } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { normalizeLabel, labelSimilarity, addDays, labelMatcher, lineMatcher, matchDocument, D } from "@/lib/finance";
import {
  type ExpectedPrefetch,
  type Order,
  noExpected,
  INVOICE_WINDOW,
  prefetchExpected,
  expectedLines,
  buildExpected,
  loadOrder,
  SupplierControlError,
} from "@/lib/services/purchasing/supplier-control-commun";

/* ───────── Facture Pennylane ───────── */

export type PennylaneInvoiceState = "non_connecte" | "aucune_facture" | "lignes_absentes" | "compare";

/**
 * Facture fournisseur Pennylane de la commande : d'abord par numéro (facture ALTAIR liée à la commande), sinon même
 * fournisseur (nom ressemblant) et date proche de la livraison, en retenant celle dont les lignes collent le mieux.
 */
/** Un nom de fournisseur et ses variantes où deux mots voisins sont collés : « Passion Froid » = « PASSIONFROID » (C03-273). */
function nameSpellings(name: string): string[] {
  const words = normalizeLabel(name).split(" ").slice(0, 8);
  return [
    name,
    ...words.slice(1).map((w, i) => [...words.slice(0, i), `${words[i]}${w}`, ...words.slice(i + 2)].join(" ")),
  ];
}
/** Gardée en mémoire : les mêmes noms reviennent pour chaque commande et chaque facture (C08-217). */
const similarityByPair = memoize((pair: string) => {
  const [a, b] = JSON.parse(pair) as [string, string];
  return Math.max(
    ...nameSpellings(a).map((x) => labelSimilarity(x, b)),
    ...nameSpellings(b).map((x) => labelSimilarity(a, x)),
  );
});
const supplierNameSimilarity = (a: string, b: string) => similarityByPair(JSON.stringify([a, b]));

/** Audit Finance F-22 (v0.460) : connexions, factures, numéros et fournisseurs lus en une fois pour tout un tableau de commandes. */
export interface InvoicePrefetch {
  connected: Set<string>;
  records: {
    id: string;
    establishmentId: string;
    number: string | null;
    thirdParty: string | null;
    date: string | null;
    amount: string | null;
    lines: unknown;
    fileLines: unknown;
    deliveryFeeHt: string | null;
    label: string | null;
  }[];
  numbers: Map<string, string[]>;
  suppliers: Map<string, string>;
  /** Meilleure ressemblance entre un nom lu sur une facture et les fournisseurs actifs du carnet (0 à 1). */
  closestSupplier: (thirdParty: string) => number | null;
  /** Ressemblance entre un fournisseur d'ALTAIR et un nom lu sur une facture (0 à 1). */
  similarity: (supplier: string, thirdParty: string) => number;
  /** Lignes attendues de toutes les commandes du tableau (test de charge 20 restaurants, v0.468). */
  expected: ExpectedPrefetch;
}

export async function prefetchPennylaneInvoices(
  ctx: AccessContext,
  orders: readonly Order[],
  dbx: DB,
): Promise<InvoicePrefetch> {
  const empty: InvoicePrefetch = {
    connected: new Set(),
    records: [],
    numbers: new Map(),
    suppliers: new Map(),
    closestSupplier: () => null,
    similarity: oncePerPair(supplierNameSimilarity),
    expected: noExpected(),
  };
  if (!orders.length) return empty;
  const R = schema.pennylaneRecords,
    C = schema.integrationConnections,
    P = schema.purchaseInvoices;
  const ests = [...new Set(orders.map((o) => o.establishmentId))];
  const refs = orders.map((o) => o.receivedDate ?? o.expectedDate).sort();
  const [conns, records, nums, sups, expected, book] = await Promise.all([
    dbx
      .select({ est: C.establishmentId })
      .from(C)
      .where(
        and(eq(C.organizationId, ctx.organizationId), eq(C.provider, "pennylane"), inArray(C.establishmentId, ests)),
      ),
    dbx
      .select({
        id: R.id,
        establishmentId: R.establishmentId,
        number: R.number,
        thirdParty: R.thirdParty,
        date: R.date,
        amount: R.amount,
        lines: R.lines,
        fileLines: R.fileLines,
        deliveryFeeHt: R.deliveryFeeHt,
        label: R.label,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          inArray(R.establishmentId, ests),
          eq(R.kind, "supplier_invoice"),
          gte(R.date, addDays(refs[0]!, -INVOICE_WINDOW.before)),
          lte(R.date, addDays(refs[refs.length - 1]!, INVOICE_WINDOW.after)),
          // Un avoir (montant négatif) n'est jamais la facture d'une commande (C03-027).
          sql`coalesce(${R.amount}, 0) >= 0`,
          sql`${R.raw}->>'archived_at' IS NULL`,
        ),
      )
      .orderBy(R.date, R.externalId),
    dbx
      .select({ orderId: P.purchaseOrderId, n: P.invoiceNumber })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          inArray(
            P.purchaseOrderId,
            orders.map((o) => o.id),
          ),
          isNull(P.cancelledAt),
        ),
      ),
    dbx
      .select({ id: schema.suppliers.id, name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(inArray(schema.suppliers.id, [...new Set(orders.map((o) => o.supplierId))])),
    prefetchExpected(ctx, orders, dbx),
    dbx
      .select({ name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt))),
  ]);
  const closest = labelMatcher(book.flatMap((x) => nameSpellings(x.name).map((name) => ({ name }))));
  const seen = new Map<string, number>();
  const numbers = new Map<string, string[]>();
  for (const x of nums)
    if (x.orderId)
      numbers.set(
        x.orderId,
        [...(numbers.get(x.orderId) ?? []), normalizeLabel(x.n ?? "").replace(/ /g, "")].filter(Boolean),
      );
  return {
    connected: new Set(conns.map((c) => c.est).filter((e): e is string => !!e)),
    records,
    numbers,
    suppliers: new Map(sups.map((x) => [x.id, x.name])),
    closestSupplier: (name) => {
      if (!seen.has(name)) seen.set(name, Math.max(0, ...nameSpellings(name).map((n) => closest(n)?.score ?? 0)));
      return seen.get(name)!;
    },
    similarity: oncePerPair(supplierNameSimilarity),
    expected,
  };
}

async function pennylaneInvoiceUnchecked(ctx: AccessContext, o: Order, dbx: DB, pre: InvoicePrefetch) {
  const ref = o.receivedDate ?? o.expectedDate;
  const from = addDays(ref, -INVOICE_WINDOW.before),
    to = addDays(ref, INVOICE_WINDOW.after);
  const connected = pre.connected.has(o.establishmentId);
  const raw = pre.records.filter(
    (r) => r.establishmentId === o.establishmentId && r.date !== null && r.date >= from && r.date <= to,
  );
  const numbers = pre.numbers.get(o.id) ?? [];
  const supName = pre.suppliers.get(o.supplierId) ?? null;
  // Finance lot 1 (v0.451) : lignes de Pennylane si elles ont les quantités, sinon celles lues dans la facture (Factur-X ou PDF).
  const records = raw.map((r) => ({ ...r, lines: effectiveLines(r as Parameters<typeof effectiveLines>[0]) }));
  if (!connected && !records.length)
    return { state: "non_connecte" as PennylaneInvoiceState, invoice: null, match: null, how: null };
  const sup = supName ? { name: supName } : null;
  const expected = await expectedLines(ctx, o, "facture", dbx, pre.expected);
  const byNumber = records.find((r) => r.number && numbers.includes(normalizeLabel(r.number).replace(/ /g, "")));
  type Rec = (typeof records)[number];
  let chosen: { r: Rec; how: string } | null = byNumber ? { r: byNumber, how: "numéro de facture" } : null;
  if (!chosen && sup) {
    const candidates = records.filter(
      (r) =>
        (r.thirdParty && pre.similarity(sup.name, r.thirdParty) >= 0.6) ||
        (!r.thirdParty && r.label && normalizeLabel(r.label).includes(normalizeLabel(sup.name))),
    );
    // « Metro » et « Metro Boissons » se ressemblent : la facture qui porte mieux le nom d'un autre fournisseur du carnet n'est
    // retenue que si toutes ses lignes sont dans la commande (même fournisseur enregistré deux fois) (C03-271).
    const elsewhere = (r: Rec) =>
      !!r.thirdParty && pre.similarity(sup.name, r.thirdParty) < (pre.closestSupplier(r.thirdParty) ?? 0);
    let best: { r: Rec; score: number; dist: number } | null = null;
    let own = 0;
    const common = lineMatcher(expected);
    for (const r of candidates.toSorted((a, b) => Number(elsewhere(a)) - Number(elsewhere(b)))) {
      const m = r.lines?.length ? common(r.lines) : null;
      const score = m ? m.matched : -1;
      if (!elsewhere(r)) own++;
      else if (own > 0 || score < 1 || m!.extra > 0) continue;
      const dist = Math.abs(Date.parse(r.date ?? ref) - Date.parse(ref));
      if (!best || score > best.score || (score === best.score && dist < best.dist)) best = { r, score, dist };
    }
    // Sans aucune ligne en commun, une facture du même fournisseur n'est retenue que si elle est la seule de la fenêtre.
    if (best && (best.score > 0 || own === 1)) chosen = { r: best.r, how: "fournisseur et date" };
  }
  if (!chosen) return { state: "aucune_facture" as PennylaneInvoiceState, invoice: null, match: null, how: null };
  const invoice = {
    id: chosen.r.id,
    number: chosen.r.number,
    date: chosen.r.date,
    amount: chosen.r.amount,
    thirdParty: chosen.r.thirdParty,
    deliveryFeeHt: chosen.r.deliveryFeeHt,
  };
  if (!chosen.r.lines)
    return { state: "lignes_absentes" as PennylaneInvoiceState, invoice, match: null, how: chosen.how };
  return {
    state: "compare" as PennylaneInvoiceState,
    invoice,
    match: matchDocument(expected, chosen.r.lines, expected.opts),
    how: chosen.how,
  };
}

type PennylaneInvoiceMatch = Awaited<ReturnType<typeof pennylaneInvoiceUnchecked>>;
const refDate = (o: Order) => o.receivedDate ?? o.expectedDate;

/**
 * Facture Pennylane de chaque commande ; une même facture n'est rattachée qu'à une commande : celle qui porte son numéro, sinon
 * une commande reçue, sinon la plus proche en date (à égalité, la première créée). Les autres commandes du même fournisseur
 * restent « facture pas encore dans Pennylane ». Règle unique du tableau de contrôle, des alertes, du bon de commande et des
 * demandes d'avoir (C03-027 : les trois derniers réclamaient l'écart d'une facture qui concernait une autre livraison).
 */
export async function invoicesByOrderUnchecked(
  ctx: AccessContext,
  orders: readonly Order[],
  dbx: DB,
  pre?: InvoicePrefetch,
): Promise<Map<string, PennylaneInvoiceMatch>> {
  const data = pre ?? (await prefetchPennylaneInvoices(ctx, orders, dbx));
  const out = new Map<string, PennylaneInvoiceMatch>();
  const owner = new Map<string, { orderId: string; rank: number; common: number; dist: number; cree: number }>();
  const souffler = souffleur();
  for (const o of orders) {
    await souffler();
    const pl = await pennylaneInvoiceUnchecked(ctx, o, dbx, data);
    out.set(o.id, pl);
    if (!pl.invoice) continue;
    const cand = {
      orderId: o.id,
      rank: pl.how === "numéro de facture" ? 2 : o.status === "received" ? 1 : 0,
      // Fournisseurs du même groupe : la facture va à la commande dont elle porte les produits (C03-272).
      common: pl.match?.lines.some((l) => l.expected && l.doc) ? 1 : 0,
      dist: Math.abs(Date.parse(pl.invoice.date ?? o.expectedDate) - Date.parse(refDate(o))),
      // Jamais l'ordre de la liste : il change d'une page à l'autre, la même facture irait à deux commandes (C12-345).
      cree: o.createdAt.getTime(),
    };
    const cur = owner.get(pl.invoice.id);
    if (
      !cur ||
      (cand.rank - cur.rank ||
        cand.common - cur.common ||
        cur.dist - cand.dist ||
        cur.cree - cand.cree ||
        (cand.orderId < cur.orderId ? 1 : -1)) > 0
    )
      owner.set(pl.invoice.id, cand);
  }
  for (const [orderId, pl] of out)
    if (pl.invoice && owner.get(pl.invoice.id)!.orderId !== orderId)
      out.set(orderId, { state: "aucune_facture", invoice: null, match: null, how: null });
  for (const o of orders) {
    const whole = withBackorders(o, orders, out, data);
    if (whole) out.set(o.id, whole);
  }
  return out;
}

/**
 * Commande livrée en deux fois mais facturée en une : la facture se compare à ce qui est arrivé en tout, reliquats reçus
 * compris. Avant, le reliquat déjà livré était signalé « facturé en trop » et proposé en demande d'avoir. Null si cette
 * lecture n'explique pas mieux la facture, ou si un reliquat a sa propre facture.
 */
function withBackorders(
  o: Order,
  orders: readonly Order[],
  found: ReadonlyMap<string, PennylaneInvoiceMatch>,
  data: InvoicePrefetch,
): PennylaneInvoiceMatch | null {
  const pl = found.get(o.id);
  if (!pl?.invoice || !pl.match || pl.match.status !== "ecart") return null;
  const later: Order[] = [];
  for (let from = [o.id]; from.length;) {
    const next = orders.filter((x) => x.backorderOfId && from.includes(x.backorderOfId) && !later.includes(x));
    later.push(...next);
    from = next.map((x) => x.id);
  }
  const arrived = later.filter((x) => x.status === "received" && !found.get(x.id)?.invoice);
  const record = data.records.find((r) => r.id === pl.invoice.id);
  const lines = record ? effectiveLines(record as Parameters<typeof effectiveLines>[0]) : null;
  if (!arrived.length || !lines) return null;
  /** Par produit, dans son unité actuelle (CMD-334). */
  const extra = new Map<string, D>();
  for (const x of arrived)
    for (const l of data.expected.lines.get(x.id) ?? [])
      extra.set(
        l.line.itemId,
        (extra.get(l.line.itemId) ?? new D(0)).plus(
          new D(l.line.receivedQuantity ?? "0").times(l.past ? l.past.factor : 1),
        ),
      );
  const past = new Map((data.expected.lines.get(o.id) ?? []).map((l) => [l.line.id, l.past]));
  const expected = buildExpected(o, "facture", data.expected).map((e) => ({
    ...e,
    quantity: new D(e.quantity).plus((extra.get(e.itemId) ?? new D(0)).div(past.get(e.lineId)?.factor ?? 1)).toFixed(),
  }));
  const match = matchDocument(expected, lines, {
    priceTolerancePct: data.expected.priceTolerance.get(o.establishmentId) ?? null,
  });
  return match.gapCount < pl.match.gapCount ? { ...pl, match } : null;
}

/**
 * Factures des commandes d'une période (tableau de contrôle, alertes). Avant de réclamer un écart, les livraisons juste avant et
 * juste après la période sont relues : un reliquat arrivé le mois suivant passait pour « facturé en trop », et la facture d'une
 * livraison de la veille pour celle du 1er du mois (CMD-320). La fiche de la commande, elle, voyait juste.
 */
export async function invoicesOfPeriodUnchecked(
  ctx: AccessContext,
  orders: readonly Order[],
  dbx: DB,
  pre?: InvoicePrefetch,
): Promise<Map<string, PennylaneInvoiceMatch>> {
  const found = await invoicesByOrderUnchecked(ctx, orders, dbx, pre);
  const gaps = orders.filter((o) => o.status === "received" && found.get(o.id)?.match?.status === "ecart");
  if (!gaps.length) return found;
  const O = schema.purchaseOrders;
  const span = INVOICE_WINDOW.before + INVOICE_WINDOW.after;
  const days = gaps.map(refDate).sort();
  const day = sql`coalesce(${O.receivedDate}, ${O.expectedDate})`;
  const known = new Set(orders.map((o) => o.id));
  const around = (
    await dbx
      .select()
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          inArray(O.establishmentId, [...new Set(gaps.map((o) => o.establishmentId))]),
          inArray(O.supplierId, [...new Set(gaps.map((o) => o.supplierId))]),
          inArray(O.status, ["sent", "confirmed", "received"]),
          sql`${day} >= ${addDays(days[0]!, -span)}`,
          sql`${day} <= ${addDays(days.at(-1)!, span)}`,
        ),
      )
  ).filter((o) => !known.has(o.id));
  if (!around.length) return found;
  const all = await invoicesByOrderUnchecked(ctx, [...orders, ...around], dbx);
  return new Map(orders.map((o) => [o.id, all.get(o.id)!]));
}

/** Facture d'une seule commande, en tenant compte des autres livraisons du même fournisseur à la même période. */
export async function orderInvoiceUnchecked(ctx: AccessContext, o: Order, dbx: DB): Promise<PennylaneInvoiceMatch> {
  const O = schema.purchaseOrders;
  const span = INVOICE_WINDOW.before + INVOICE_WINDOW.after;
  const day = sql`coalesce(${O.receivedDate}, ${O.expectedDate})`;
  const around = (supplierIds: string[]) =>
    dbx
      .select()
      .from(O)
      .where(
        and(
          eq(O.organizationId, ctx.organizationId),
          eq(O.establishmentId, o.establishmentId),
          inArray(O.supplierId, supplierIds),
          ne(O.id, o.id),
          inArray(O.status, ["sent", "confirmed", "received"]),
          sql`${day} >= ${addDays(refDate(o), -span)}`,
          sql`${day} <= ${addDays(refDate(o), span)}`,
        ),
      );
  const pl = (await invoicesByOrderUnchecked(ctx, [o, ...(await around([o.supplierId]))], dbx)).get(o.id)!;
  // Facture sans aucun produit de la commande : est-ce celle d'un autre fournisseur du même groupe (C03-272) ?
  const name = pl.invoice?.thirdParty;
  if (!name || pl.how === "numéro de facture" || pl.match?.lines.some((l) => l.expected && l.doc)) return pl;
  const book = await dbx
    .select({ id: schema.suppliers.id, name: schema.suppliers.name })
    .from(schema.suppliers)
    .where(eq(schema.suppliers.organizationId, ctx.organizationId));
  const group = book.filter((x) => x.id !== o.supplierId && supplierNameSimilarity(x.name, name) >= 0.6);
  if (!group.length) return pl;
  const all = await around([o.supplierId, ...group.map((x) => x.id)]);
  return (await invoicesByOrderUnchecked(ctx, [o, ...all], dbx)).get(o.id)!;
}

/** Facture Pennylane de la commande comparée aux prix commandés et aux quantités reçues. */
export async function pennylaneInvoiceControl(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o) throw new SupplierControlError("Bon de commande introuvable.", { code: "introuvable" });
  return orderInvoiceUnchecked(ctx, o, dbx);
}
