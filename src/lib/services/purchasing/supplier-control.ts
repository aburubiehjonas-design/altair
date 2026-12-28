/**
 * Contrôle fournisseur au détail près (sans saisie) :
 * - bon de livraison photographié à la réception, lu automatiquement et gratuitement sur le serveur (OCR Tesseract local,
 *   puis règles) ; si la direction a ajouté une clé Anthropic (facultatif), le modèle Claude lit à la place, dans le plafond
 *   de l'assistant. Comparé ligne à ligne à la commande : manquants, quantités, prix ; la réception se préremplit ;
 * - facture fournisseur lue dans Pennylane (lecture seule), comparée ligne à ligne aux prix commandés et aux quantités reçues.
 * La comparaison est recalculée à chaque affichage (rien n'est figé) ; chaque écart alimente le centre d'alertes, le
 * déclencheur d'automatisation « ecart_fournisseur » et, au moment de la lecture du bon, une notification immédiate.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 */
import { oncePerPair } from "@/lib/cache/memo";
import { souffleur } from "@/lib/web/souffleur";
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { effectiveLines } from "@/lib/pennylane/invoice-file";
import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { groupBy, memoize } from "@/lib/cache/memo";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import {
  D,
  Money,
  addDays,
  MATCH_THRESHOLD,
  labelMatcher,
  labelSimilarity,
  lineMatcher,
  gapsLeftByInvoice,
  matchDocument,
  normalizeLabel,
  overchargedHt,
  type DocumentLine,
  type DocumentMatch,
  type ExpectedLine,
  type MatchOptions,
} from "@/lib/finance";
import { AiProviderError, readDeliveryNote, type DeliveryNoteMime, type DeliveryNoteRead } from "@/lib/ai/provider";
import { OcrError, ocrReadings, photoTurn } from "@/lib/ocr/tesseract";
import { resolveItemContent } from "@/lib/finance/stock";
import { mergeReadings, parseDeliveryNoteText, readEnough, withoutLostComma } from "@/lib/ocr/delivery-note-text";
import { referenceKey, referencesToLearn, type Learned } from "@/lib/stock/reference-learning";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  closedLineUnit,
  unitsBeforeChangeUnchecked,
  type UnitChange,
} from "@/lib/services/purchasing/purchases-commun";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { aiConnection, aiMonthSpend, type AiBudgetConfig } from "@/lib/services/steering/ai-budget";
import { notify } from "@/lib/services/core/feedback";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { DomainError } from "@/lib/errors";
import { parisDate } from "@/lib/team/clock";
import { uniqueViolation } from "@/lib/services/platform/platform-catalog-common";

export class SupplierControlError extends DomainError {}
/** Photo du bon prise de travers : `turn` = degrés à tourner, dans le sens des aiguilles, avant de la relire. */
export class PhotoTurnedError extends SupplierControlError {
  constructor(
    message: string,
    readonly turn: 90 | 180 | 270,
  ) {
    super(message);
  }
}
/** Photo réduite dans le navigateur avant envoi (limite des formulaires : 5 Mo). */
export const MAX_NOTE_BYTES = 4_500_000;
/** Pages d'un même bon : au-delà, la liste des lignes et la pièce jointe à la réclamation grossiraient sans fin (C13-129). */
export const MAX_NOTE_PAGES = 15;
const TOO_MANY_PAGES = `Un bon de livraison se lit en ${MAX_NOTE_PAGES} pages au plus. Les pages déjà lues sont gardées.`;
const tooManyPages = (note: { pages?: string[] }) => (note.pages?.length ?? 0) + 1 >= MAX_NOTE_PAGES;
/** Fenêtre des alertes « écart fournisseur » (jours). */
export const SUPPLIER_ALERT_DAYS = 30;
/** Une facture Pennylane est cherchée de 7 jours avant à 45 jours après la livraison. */
export const INVOICE_WINDOW = { before: 7, after: 45 } as const;

type Order = typeof schema.purchaseOrders.$inferSelect;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

async function loadOrder(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) return null;
  const [o] = await dbx
    .select()
    .from(schema.purchaseOrders)
    .where(and(eq(schema.purchaseOrders.id, id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
  if (!o) return null;
  await requireEstablishment(ctx, o.establishmentId, dbx);
  return o;
}

/**
 * Lignes attendues d'une commande. `basis` « commande » : quantités et prix commandés (bon de livraison) ; « facture » :
 * quantités reçues si la commande est reçue, prix commandés (facture). Libellés déjà vus sur les factures du produit et
 * références fournisseur servent d'alias. Sans contrôle de droits.
 */
async function expectedLines(
  ctx: AccessContext,
  o: Order,
  basis: "commande" | "facture",
  dbx: DB,
  pre?: ExpectedPrefetch,
): Promise<ExpectedLine[] & { opts: MatchOptions }> {
  const data = pre ?? (await prefetchExpected(ctx, [o], dbx));
  return Object.assign(buildExpected(o, basis, data), {
    opts: { priceTolerancePct: data.priceTolerance.get(o.establishmentId) ?? null },
  });
}

type OrderLine = typeof schema.purchaseOrderLines.$inferSelect;
/** Ligne de commande et ce que l'article en dit : seulement les colonnes utiles au rapprochement. */
export interface ExpectedSource {
  /** Commande close avant que le produit passe au litre : unité et contenance de ce jour-là (CMD-333). */
  past?: UnitChange;
  line: Pick<
    OrderLine,
    "id" | "orderId" | "itemId" | "packSize" | "quantity" | "unitPriceHt" | "receivedQuantity" | "receivedUnitPriceHt"
  >;
  name: string;
  unit: string;
  barcode: string | null;
  supplierRef: string | null;
  defaultSupplierId: string | null;
  packSize: string | null;
  netQuantity: string | null;
  netUnit: string | null;
}
const offerKey = (supplierId: string, itemId: string) => `${supplierId}|${itemId}`;
const noExpected = (): ExpectedPrefetch => ({
  lines: new Map(),
  aliases: new Map(),
  offers: new Map(),
  priceTolerance: new Map(),
});

/**
 * Test de charge 20 restaurants (v0.468) : lignes, alias et références de plusieurs commandes lus en 3 requêtes au lieu
 * de 3 par commande (À payer, Factures, Contrôle des commandes lisaient jusqu'à 1 200 requêtes par page).
 */
export interface ExpectedPrefetch {
  /** Lignes rangées par commande, dans l'ordre du bon. */
  lines: Map<string, ExpectedSource[]>;
  /** Libellés déjà vus sur les factures, rangés par article. */
  aliases: Map<string, { label: string }[]>;
  /** Références fournisseur, rangées par fournisseur et article (`offerKey`). */
  offers: Map<string, { ref: string | null; label: string | null }[]>;
  /** Tolérance d'écart de prix par établissement (audit Achats du 20/12/2026, lot 2) ; null = 0 %. */
  priceTolerance: Map<string, string | null>;
}

async function prefetchExpected(ctx: AccessContext, orders: readonly Order[], dbx: DB): Promise<ExpectedPrefetch> {
  if (!orders.length) return noExpected();
  const L = schema.purchaseOrderLines,
    I = schema.purchaseItems;
  const lines = await dbx
    .select({
      line: {
        id: L.id,
        orderId: L.orderId,
        itemId: L.itemId,
        packSize: L.packSize,
        quantity: L.quantity,
        unitPriceHt: L.unitPriceHt,
        receivedQuantity: L.receivedQuantity,
        receivedUnitPriceHt: L.receivedUnitPriceHt,
        createdAt: L.createdAt,
      },
      name: I.name,
      unit: I.unit,
      barcode: I.barcode,
      // La référence de la fiche ne vaut que pour le fournisseur qu'elle désigne : chez un autre, elle peut être celle d'un autre article (CMD-343).
      supplierRef: I.supplierRef,
      defaultSupplierId: I.defaultSupplierId,
      packSize: I.packSize,
      netQuantity: I.netQuantity,
      netUnit: I.netUnit,
    })
    .from(L)
    .innerJoin(I, eq(I.id, L.itemId))
    .where(
      and(
        inArray(
          L.orderId,
          orders.map((o) => o.id),
        ),
        eq(L.organizationId, ctx.organizationId),
      ),
    )
    .orderBy(L.orderId, L.position);
  const ids = [...new Set(lines.map((l) => l.line.itemId))];
  const changes = await unitsBeforeChangeUnchecked(ctx.organizationId, ids, dbx);
  const orderOf = new Map(orders.map((o) => [o.id, o]));
  const dated = lines.map((l): ExpectedSource => {
    const change = changes.get(l.line.itemId),
      o = orderOf.get(l.line.orderId)!;
    // Une commande encore ouverte a été convertie avec le produit.
    return change && o.status === "received" && closedLineUnit(o, l.line, l.unit, change) === change.unit
      ? { ...l, past: change }
      : l;
  });
  const sups = [...new Set(orders.map((o) => o.supplierId))];
  const [aliases, offers] = ids.length
    ? await Promise.all([
        dbx
          .select({ itemId: schema.purchaseInvoiceLines.itemId, label: schema.purchaseInvoiceLines.label })
          .from(schema.purchaseInvoiceLines)
          .where(
            and(
              eq(schema.purchaseInvoiceLines.organizationId, ctx.organizationId),
              inArray(schema.purchaseInvoiceLines.itemId, ids),
            ),
          )
          // Les libellés les plus courants d'abord : le plafond gardait des lignes au hasard, et le rapprochement changeait (C12-113).
          .groupBy(schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
          .orderBy(sql`count(*) DESC`, schema.purchaseInvoiceLines.itemId, schema.purchaseInvoiceLines.label)
          .limit(Math.max(500, ids.length * 20)),
        dbx
          .select({
            itemId: schema.supplierOffers.itemId,
            supplierId: schema.supplierOffers.supplierId,
            ref: schema.supplierOffers.supplierRef,
            label: schema.supplierOffers.label,
          })
          .from(schema.supplierOffers)
          .where(
            and(
              eq(schema.supplierOffers.organizationId, ctx.organizationId),
              inArray(schema.supplierOffers.supplierId, sups),
              inArray(schema.supplierOffers.itemId, ids),
              isNull(schema.supplierOffers.archivedAt),
            ),
          ),
      ])
    : [[], []];
  const estIds = [...new Set(orders.map((o) => o.establishmentId))];
  const control = await purchaseControlForUnchecked(ctx, estIds, dbx);
  const priceTolerance = new Map(estIds.map((id) => [id, control.get(id)?.priceTolerancePct ?? null]));
  return {
    lines: groupBy(dated, (l) => l.line.orderId),
    aliases: groupBy(aliases, (a) => a.itemId ?? ""),
    offers: groupBy(offers, (x) => offerKey(x.supplierId, x.itemId)),
    priceTolerance,
  };
}

function buildExpected(o: Order, basis: "commande" | "facture", data: ExpectedPrefetch): ExpectedLine[] {
  const own = data.lines.get(o.id) ?? [];
  const received = basis === "facture" && o.status === "received";
  return own.map(
    ({ line: l, name, unit, barcode, supplierRef, defaultSupplierId, packSize, netQuantity, netUnit, past }) => {
      const sheetRef = !defaultSupplierId || defaultSupplierId === o.supplierId ? supplierRef : null;
      const offers = data.offers.get(offerKey(o.supplierId, l.itemId)) ?? [];
      return {
        lineId: l.id,
        itemId: l.itemId,
        name,
        unit: past?.unit ?? unit,
        // « 3 fûts » reçus, facturés « 3 fûts » ou « 90 L » : la même livraison.
        content: past ? { quantity: past.factor, unit } : resolveItemContent({ name, unit, netQuantity, netUnit }),
        aliases: [
          ...(data.aliases.get(l.itemId) ?? []).map((a) => a.label),
          ...offers.filter((x) => x.label).map((x) => x.label!),
        ],
        references: [barcode, sheetRef, ...offers.map((x) => x.ref)].filter((x): x is string => !!x),
        packSize: past ? l.packSize : (l.packSize ?? packSize),
        quantity: received ? (l.receivedQuantity ?? "0") : l.quantity,
        unitPriceHt: l.unitPriceHt,
      };
    },
  );
}

/* ───────── Bon de livraison photographié ───────── */

/**
 * Enregistre la photo (ou le PDF) du bon de livraison d'une commande et la fait lire automatiquement : lecture locale et
 * gratuite (OCR + règles) par défaut ; modèle Claude seulement si une clé Anthropic est active et sous son plafond mensuel
 * (option facultative). Une lecture qui échoue est conservée (statut « echec ») avec son motif.
 */
export async function scanDeliveryNote(
  ctx: AccessContext,
  orderId: string,
  bytes: Uint8Array,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Photo déjà redressée par l'écran : lue et enregistrée telle quelle. */
  turned = false,
  /** Page suivante du bon déjà lu : ses lignes s'ajoutent. Avant, elle le remplaçait et la 1re page passait en manquants. */
  nextPage = false,
) {
  assertPermission(ctx, "purchases.manage");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o) throw new SupplierControlError("Bon de commande introuvable.", { code: "introuvable" });
  if (o.status === "draft" || o.status === "cancelled")
    throw new SupplierControlError("Le bon de livraison se lit sur une commande envoyée, confirmée ou reçue.");
  if (!bytes.length) throw new SupplierControlError("Fichier vide.");
  if (bytes.length > MAX_NOTE_BYTES)
    throw new SupplierControlError(
      "Fichier trop lourd : 4,5 Mo au maximum (PDF) ; une photo est réduite automatiquement.",
    );
  const mime = sniffMime(bytes) as DeliveryNoteMime | null;
  if (!mime) throw new SupplierControlError("Photo au format JPEG, PNG ou WebP, ou PDF, seulement.");
  const previous = nextPage ? await latestScan(ctx, o.id, dbx) : null;
  if (nextPage && (previous?.status !== "lu" || !previous.extracted))
    throw new SupplierControlError("Photographiez d'abord la première page du bon.");
  if (previous?.extracted && tooManyPages(previous.extracted)) throw new SupplierControlError(TOO_MANY_PAGES);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  // Clé Anthropic : option facultative. Démonstration, clé absente, en erreur ou plafond atteint → lecture locale gratuite.
  const c =
    org?.isDemo && process.env.ALTAIR_AI_TRANSPORT !== "mock" ? null : await aiConnection(ctx.organizationId, dbx);
  const cap = new D(((c?.publicConfig ?? {}) as Partial<AiBudgetConfig>).monthlyCapUsd ?? "20");
  const useAi =
    !!c?.secretEnc && c.status === "connected" && new D(await aiMonthSpend(ctx.organizationId, now, dbx)).lt(cap);
  let engine: "ocr" | "ia" = useAi ? "ia" : "ocr";

  let status: "lu" | "echec" = "lu",
    error: string | null = null,
    extracted = null as (DeliveryNoteRead & { engine?: "ocr" | "ia"; pages?: string[] }) | null,
    cost = "0";
  const readLocally = async () => {
    const expected = await expectedLines(ctx, o, "commande", dbx);
    const names = expected.flatMap((e) => [e.name, ...(e.aliases ?? [])]);
    // Une seule lecture perd des virgules ou des lignes entières (cases tracées, colonnes écartées) : le bon est relu autrement
    // tant que tous les produits commandés ne sont pas retrouvés, et les lectures se complètent (C03-156).
    const notes = (texts: readonly string[]) => texts.map((t) => parseDeliveryNoteText(t, names));
    const texts = await ocrReadings(bytes, mime, (all) => readEnough(notes(all), names, expected.length));
    const note = mergeReadings(notes(texts), names);
    return { ...withoutLostComma(note, expected), engine: "ocr" as const };
  };
  try {
    if (useAi) {
      try {
        const r = await readDeliveryNote(open(c!.secretEnc!), { bytes, mime });
        extracted = { ...r.note, engine };
        cost = r.costUsd;
      } catch (e) {
        if (!(e instanceof AiProviderError)) throw e;
        if (e.code === "auth")
          await dbx
            .update(schema.integrationConnections)
            .set({ status: "error", lastError: e.message })
            // Une nouvelle clé enregistrée pendant la lecture n'est pas marquée en erreur (C12-050).
            .where(connexionInchangee(c!));
        // IA indisponible (clé refusée, refus, réseau) : la lecture locale prend le relais (audit IA-02).
        engine = "ocr";
        extracted = await readLocally();
      }
    } else {
      extracted = await readLocally();
    }
    if (!extracted.lines.length) {
      status = "echec";
      error = "Aucune ligne de produit lue : reprenez la photo bien à plat, en entier, nette et bien éclairée.";
    }
  } catch (e) {
    status = "echec";
    error = e instanceof AiProviderError || e instanceof OcrError ? e.message : "Erreur technique pendant la lecture.";
    if (!(e instanceof AiProviderError) && !(e instanceof OcrError)) console.error("[bon de livraison]", e);
  }
  // Photo prise de travers ou à l'envers : rien n'est enregistré, l'écran la redresse et la renvoie une seule fois.
  if (extracted && !extracted.lines.length && engine === "ocr" && !turned) {
    const turn = await photoTurn(bytes, mime);
    if (turn) throw new PhotoTurnedError(error!, turn);
  }
  // Page illisible : rien n'est enregistré, les pages déjà lues restent.
  if (nextPage && (status === "echec" || !extracted))
    throw new SupplierControlError(`${error} Les pages déjà lues sont gardées.`);
  const scan = await dbx.transaction(async (tx) => {
    // Deux téléphones photographient chacun une page : l'une après l'autre, sinon la seconde effaçait la première (C13-129).
    await unSeulGeste(tx, `bon-livraison:${o.id}`);
    if (nextPage && extracted) {
      const before = await latestScan(ctx, o.id, tx as unknown as DB);
      if (before?.status !== "lu" || !before.extracted)
        throw new SupplierControlError("Photographiez d'abord la première page du bon.");
      if (tooManyPages(before.extracted)) throw new SupplierControlError(TOO_MANY_PAGES);
      extracted = addNotePage(before.id, before.extracted, extracted);
    }
    const [row] = await tx
      .insert(schema.deliveryNoteScans)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: o.establishmentId,
        orderId: o.id,
        content: Buffer.from(bytes),
        mime,
        size: bytes.length,
        status,
        extracted,
        error,
        costUsd: cost,
        createdBy: ctx.userId,
        // L'heure du verrou, pas celle du début de l'envoi : la dernière page ajoutée reste la dernière lue.
        ...(nextPage ? { createdAt: sql`clock_timestamp()` } : {}),
      })
      .returning({ id: schema.deliveryNoteScans.id, createdAt: schema.deliveryNoteScans.createdAt });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.delivery_note_scan",
      entityType: "purchase_order",
      entityId: o.id,
      after: {
        scanId: row!.id,
        status,
        engine,
        page: (extracted?.pages?.length ?? 0) + 1,
        lines: extracted?.lines.length ?? 0,
        number: extracted?.number ?? null,
        costUsd: cost,
        mime,
        size: bytes.length,
      },
    });
    return row!;
  });
  const control = status === "lu" ? await deliveryNoteControlUnchecked(ctx, o, dbx) : null;
  if (control?.match) await learnReferencesUnchecked(ctx, o, scan.id, control.match, dbx);
  // Nouvelle page ou photo reprise : l'alerte précédente, pas encore lue, annonçait des manquants qui n'en sont plus.
  if (status === "lu") await settleGapAlerts(ctx, o.id, dbx);
  // Écart à la lecture : notification immédiate aux personnes qui gèrent les achats de l'établissement.
  if (control?.match && control.match.status === "ecart") {
    const people = (await membersWithAccess(dbx, ctx.organizationId, o.establishmentId)).filter(
      (m) => m.access && hasPermission(m, "purchases.manage") && m.id !== ctx.userId,
    );
    const [sup] = await dbx
      .select({ name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(eq(schema.suppliers.id, o.supplierId));
    await notify(
      dbx,
      ctx.organizationId,
      people.map((p) => p.id),
      {
        kind: "ecart_fournisseur",
        title:
          `Bon de livraison ${sup?.name ?? ""} : ${control.match.gapCount} écart${control.match.gapCount > 1 ? "s" : ""}`.replace(
            /\s+/g,
            " ",
          ),
        body: gapSummary(control.match),
        establishmentId: o.establishmentId,
        href: `/achats/commandes/${o.id}`,
      },
    );
  }
  return { scanId: scan.id, status, error, control };
}

/** Alertes d'écart encore non lues d'une commande : réglées, leur texte ne vaut plus. */
const settleGapAlerts = (ctx: AccessContext, orderId: string, dbx: Parameters<typeof settleNotifications>[0]) =>
  settleNotifications(dbx, ctx.organizationId, {
    kinds: ["ecart_fournisseur"],
    href: `/achats/commandes/${orderId}`,
  });

type NotePage = NonNullable<Scan["extracted"]>;
/**
 * Page suivante d'un bon : ses lignes s'ajoutent. Celles qui terminent la page 1 et recommencent la page 2 (photos qui se
 * recouvrent) comptent une fois ; une page dont toutes les lignes sont connues est refusée.
 */
function addNotePage(scanId: string, before: NotePage, page: NotePage): NotePage {
  const key = (l: NotePage["lines"][number]) => JSON.stringify([l.label, l.reference, l.quantity, l.lineHt]);
  const seen = before.lines.map(key),
    added = page.lines.map(key);
  const known = new Set(seen);
  if (added.every((k) => known.has(k)))
    throw new SupplierControlError("Cette page est déjà lue : photographiez la page suivante.");
  let overlap = Math.min(seen.length, added.length);
  while (overlap > 0 && !added.slice(0, overlap).every((k, i) => k === seen[seen.length - overlap + i])) overlap--;
  return {
    ...page,
    supplierName: before.supplierName ?? page.supplierName,
    number: before.number ?? page.number,
    date: before.date ?? page.date,
    lines: [...before.lines, ...page.lines.slice(overlap)],
    pages: [...(before.pages ?? []), scanId],
  };
}

/**
 * Retirer un bon de livraison lu (photo floue, mauvais document : Jonas, 15/12/2026 « impossible de retirer le bon ») : la lecture
 * et sa photo sont supprimées, la commande revient à « aucun bon lu » (ou au bon précédent). Inscrit au journal d'audit.
 */
export async function removeDeliveryNoteScan(ctx: AccessContext, orderId: string, scanId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o || !isUuid(scanId)) throw new SupplierControlError("Bon de livraison introuvable.", { code: "introuvable" });
  const S = schema.deliveryNoteScans;
  await dbx.transaction(async (tx) => {
    const r = await tx
      .delete(S)
      .where(and(eq(S.id, scanId), eq(S.orderId, o.id), eq(S.organizationId, ctx.organizationId)))
      .returning({ id: S.id, status: S.status });
    if (!r.length) throw new SupplierControlError("Bon de livraison introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.delivery_note_removed",
      entityType: "purchase_order",
      entityId: o.id,
      before: { scanId, status: r[0]!.status },
    });
    await settleGapAlerts(ctx, o.id, tx);
  });
}

/**
 * Références apprises du bon lu (sans saisie) : code-barres ou référence fournisseur d'une ligne rapprochée par son libellé,
 * enregistrés sur la fiche produit s'ils y manquent ; le prochain bon est alors reconnu par sa référence. Gardées sur la
 * lecture (affichage) et au journal d'audit. Sans contrôle de droits (appelé après lecture d'un bon autorisée).
 */
async function learnReferencesUnchecked(
  ctx: AccessContext,
  o: Order,
  scanId: string,
  match: DocumentMatch,
  dbx: DB,
): Promise<Learned[]> {
  const I = schema.purchaseItems;
  const pairs = match.lines.filter((l) => l.expected && l.doc?.reference);
  if (!pairs.length) return [];
  const ids = [...new Set(pairs.map((l) => l.expected!.itemId))];
  const items = await dbx
    .select({
      id: I.id,
      name: I.name,
      barcode: I.barcode,
      supplierRef: I.supplierRef,
      defaultSupplierId: I.defaultSupplierId,
    })
    .from(I)
    .where(and(eq(I.organizationId, ctx.organizationId), inArray(I.id, ids)));
  const byId = new Map(items.map((i) => [i.id, i]));
  const cands = pairs.flatMap((l) => {
    const it = byId.get(l.expected!.itemId);
    return it
      ? [
          {
            itemId: it.id,
            score: l.score,
            docReference: l.doc!.reference,
            itemBarcode: it.barcode,
            itemSupplierRef: it.supplierRef,
            itemDefaultSupplierId: it.defaultSupplierId,
          },
        ]
      : [];
  });
  const codes = cands.map((c) => (c.docReference ?? "").replace(/[\s-]/g, "")).filter((c) => /^\d{8,14}$/.test(c));
  const taken = new Set(
    (codes.length
      ? await dbx
          .select({ b: I.barcode })
          .from(I)
          .where(and(eq(I.organizationId, ctx.organizationId), sql`${I.barcode} IS NOT NULL`))
      : []
    ).map((r) => r.b!),
  );
  // Bons déjà lus sur d'autres commandes de ce fournisseur : une référence y est confirmée si elle suit le même produit.
  const S = schema.deliveryNoteScans;
  const earlier = await dbx
    .select({ extracted: S.extracted })
    .from(S)
    .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, S.orderId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(schema.purchaseOrders.supplierId, o.supplierId),
        ne(S.orderId, o.id),
        eq(S.status, "lu"),
      ),
    )
    .orderBy(desc(S.createdAt))
    .limit(30);
  const read = earlier.flatMap((e) => e.extracted?.lines ?? []).filter((l) => l.reference);
  const confirmed = new Set(
    pairs.flatMap((p) =>
      read
        .filter((l) => labelSimilarity(l.label, p.doc!.label) >= MATCH_THRESHOLD)
        .map((l) => referenceKey(p.expected!.itemId, l.reference)),
    ),
  );
  const todo = referencesToLearn(cands, o.supplierId, taken, confirmed);
  if (!todo.length) return [];
  return dbx.transaction(async (tx) => {
    const done: (Learned & { name: string })[] = [];
    for (const l of todo) {
      const set =
        l.kind === "barcode"
          ? { barcode: l.code, updatedAt: new Date() }
          : { supplierRef: l.code, updatedAt: new Date() };
      const empty = l.kind === "barcode" ? isNull(I.barcode) : isNull(I.supplierRef);
      try {
        const r = await tx.transaction((sp) =>
          sp
            .update(I)
            .set(set)
            .where(and(eq(I.id, l.itemId), eq(I.organizationId, ctx.organizationId), empty))
            .returning({ id: I.id }),
        );
        if (r.length) done.push({ ...l, name: byId.get(l.itemId)!.name });
      } catch (e) {
        if (!uniqueViolation(e)) throw e;
        /* code-barres pris entre-temps par un autre produit : ignoré */
      }
    }
    if (!done.length) return [];
    const [cur] = await tx
      .select({ extracted: schema.deliveryNoteScans.extracted })
      .from(schema.deliveryNoteScans)
      .where(eq(schema.deliveryNoteScans.id, scanId))
      .for("update");
    if (cur?.extracted)
      await tx
        .update(schema.deliveryNoteScans)
        .set({ extracted: { ...cur.extracted, learned: done } })
        .where(eq(schema.deliveryNoteScans.id, scanId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_item.references_learned",
      entityType: "purchase_order",
      entityId: o.id,
      after: { scanId, learned: done.map(({ itemId, kind, code }) => ({ itemId, kind, code })) },
    });
    return done;
  });
}

/** Résumé en une ligne : « 1 manquant, 2 prix différents · incidence +12,40 € HT ». */
export function gapSummary(m: DocumentMatch): string {
  const count = (k: string) => m.lines.filter((l) => l.gaps.includes(k as never)).length;
  const parts = [
    [count("manquant"), "manquant", "manquants"],
    [count("quantite"), "quantité différente", "quantités différentes"],
    [count("prix"), "prix différent", "prix différents"],
    [count("en_plus"), "produit non commandé", "produits non commandés"],
    [count("a_verifier"), "ligne à vérifier", "lignes à vérifier"],
  ] as const;
  const txt = parts
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n > 1 ? many : one}`)
    .join(", ");
  const impact = m.impactHt.isZero()
    ? ""
    : ` · incidence ${m.impactHt.isNegative() ? "−" : "+"}${m.impactHt.amount.abs().toFixed(2).replace(".", ",")} € HT`;
  return (txt || "aucun écart") + impact;
}

const scanColumns = () => {
  const S = schema.deliveryNoteScans;
  return {
    id: S.id,
    orderId: S.orderId,
    status: S.status,
    extracted: S.extracted,
    error: S.error,
    mime: S.mime,
    size: S.size,
    createdAt: S.createdAt,
    createdBy: S.createdBy,
  };
};
type ScanRow = typeof schema.deliveryNoteScans.$inferSelect;
type Scan = Pick<
  ScanRow,
  "id" | "orderId" | "status" | "extracted" | "error" | "mime" | "size" | "createdAt" | "createdBy"
>;

async function latestScan(ctx: AccessContext, orderId: string, dbx: DB) {
  const S = schema.deliveryNoteScans;
  const [s] = await dbx
    .select(scanColumns())
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.orderId, orderId)))
    .orderBy(desc(S.createdAt))
    .limit(1);
  return s ?? null;
}

/** Pages du bon de livraison affiché, dans l'ordre, pour les montrer dans la commande : photo ou PDF. */
export async function deliveryNotePages(
  ctx: AccessContext,
  scan: Pick<Scan, "id" | "extracted" | "orderId">,
  dbx: DB = defaultDb,
): Promise<{ id: string; pdf: boolean }[]> {
  assertPermission(ctx, "purchases.view");
  const ids = [...(scan.extracted?.pages ?? []), scan.id];
  const S = schema.deliveryNoteScans;
  const rows = await dbx
    .select({ id: S.id, mime: S.mime })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.orderId, scan.orderId), inArray(S.id, ids)));
  return ids.flatMap((id) => {
    const r = rows.find((x) => x.id === id);
    return r ? [{ id, pdf: r.mime === "application/pdf" }] : [];
  });
}

/** Dernier bon de livraison de chaque commande, en une requête (tableaux de contrôle). */
export async function prefetchLatestScans(
  ctx: AccessContext,
  orderIds: readonly string[],
  dbx: DB,
): Promise<Map<string, Scan>> {
  if (!orderIds.length) return new Map();
  const S = schema.deliveryNoteScans;
  const rows = await dbx
    .selectDistinctOn([S.orderId], scanColumns())
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.orderId, [...orderIds])))
    .orderBy(S.orderId, desc(S.createdAt));
  return new Map<string, Scan>(rows.map((r) => [r.orderId, r]));
}

export async function deliveryNoteControlUnchecked(
  ctx: AccessContext,
  o: Order,
  dbx: DB,
  pre?: { scans: Map<string, Scan>; expected: ExpectedPrefetch },
) {
  const scan = pre ? (pre.scans.get(o.id) ?? null) : await latestScan(ctx, o.id, dbx);
  if (!scan) return { scan: null, match: null, prefill: null };
  if (scan.status !== "lu" || !scan.extracted) return { scan, match: null, prefill: null };
  const expected = await expectedLines(ctx, o, "commande", dbx, pre?.expected);
  const match = matchDocument(expected, scan.extracted.lines as DocumentLine[], expected.opts);
  // Préremplissage de la réception : quantité et prix lus, ligne par ligne (0 pour un manquant).
  const prefill: Record<string, { quantity: string; unitPriceHt: string | null }> = {};
  for (const l of match.lines) {
    if (!l.expected) continue;
    if (!l.doc) {
      prefill[l.expected.lineId] = { quantity: "0", unitPriceHt: null };
      continue;
    }
    if (l.docQuantity !== null)
      prefill[l.expected.lineId] = {
        quantity: l.docQuantity.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed(),
        // Même prix, à l'arrondi près : la réception garde le prix commandé, sans faux écart au dix-millième.
        unitPriceHt: l.priceGap?.isZero()
          ? null
          : (l.docUnitPrice?.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed() ?? null),
      };
  }
  return { scan, match, prefill, number: scan.extracted.number };
}

/** Dernier bon de livraison lu d'une commande, comparé à la commande (quantités et prix commandés). */
export async function deliveryNoteControl(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o) throw new SupplierControlError("Bon de commande introuvable.", { code: "introuvable" });
  return deliveryNoteControlUnchecked(ctx, o, dbx);
}

/** Fichier du dernier bon de livraison (ou d'un scan précis) d'une commande. */
export async function readDeliveryNoteFile(ctx: AccessContext, orderId: string, scanId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.view");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o || !isUuid(scanId)) return null;
  const S = schema.deliveryNoteScans;
  const [s] = await dbx
    .select({ content: S.content, mime: S.mime })
    .from(S)
    .where(and(eq(S.id, scanId), eq(S.orderId, o.id), eq(S.organizationId, ctx.organizationId)));
  return s ? { bytes: new Uint8Array(s.content), mime: s.mime } : null;
}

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
      ),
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
 * une commande reçue, sinon la plus proche en date (à égalité, la première de la liste). Les autres commandes du même fournisseur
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
  const owner = new Map<string, { orderId: string; rank: number; common: number; dist: number }>();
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
    };
    const cur = owner.get(pl.invoice.id);
    if (!cur || (cand.rank - cur.rank || cand.common - cur.common || cur.dist - cand.dist) > 0)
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

/* ───────── Écarts traités, alertes ───────── */

type AckColumns = Pick<Order, "supplierGapsAckAt" | "supplierGapsAckInvoice">;
const invoiceKey = (i: { id: string; number: string | null }) => i.number?.trim() || i.id;

/** Écart du bon de livraison traité : seulement si le bon a été lu avant. */
export const noteGapsAcknowledged = (o: AckColumns, scan: { createdAt: Date } | null) =>
  !!o.supplierGapsAckAt && !!scan && scan.createdAt <= o.supplierGapsAckAt;

/** Écart de la facture traité : seulement si cette facture était déjà comparée à ce moment-là (C03-203). */
export const invoiceGapsAcknowledged = (o: AckColumns, invoice: { id: string; number: string | null } | null) =>
  !!o.supplierGapsAckAt &&
  (o.supplierGapsAckInvoice === "toutes" || (!!invoice && o.supplierGapsAckInvoice === invoiceKey(invoice)));

/** Marque les écarts de la commande comme vus et traités (avoir demandé, accord du fournisseur…). */
export async function acknowledgeSupplierGaps(ctx: AccessContext, orderId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "purchases.manage");
  const o = await loadOrder(ctx, orderId, dbx);
  if (!o) throw new SupplierControlError("Bon de commande introuvable.", { code: "introuvable" });
  const seen = o.status === "received" ? await orderInvoiceUnchecked(ctx, o, dbx) : null;
  const ackInvoice = seen?.match && seen.invoice ? invoiceKey(seen.invoice) : null;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.purchaseOrders)
      .set({ supplierGapsAckAt: new Date(), supplierGapsAckBy: ctx.userId, supplierGapsAckInvoice: ackInvoice })
      .where(and(eq(schema.purchaseOrders.id, o.id), eq(schema.purchaseOrders.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "purchase_order.supplier_gaps_ack",
      entityType: "purchase_order",
      entityId: o.id,
      before: { ackAt: o.supplierGapsAckAt },
      after: { invoice: ackInvoice },
    });
    await settleGapAlerts(ctx, o.id, tx);
  });
}

export interface SupplierGap {
  orderId: string;
  orderNumber: string | null;
  establishmentId: string;
  establishmentName: string;
  supplierName: string;
  source: "bon_de_livraison" | "pennylane";
  date: string;
  summary: string;
  gapCount: number;
  impactHt: Money;
  /**
   * Montant facturé en trop, ligne à ligne : un manque de 15 € n'efface pas un surcoût de 9 € (C03-172). Le bon de livraison
   * vaut 0 dès que la facture est comparée : c'est elle qui fait foi, le même surcoût ne compte pas deux fois (C03-173).
   * Seules les lignes que la facture laisse « à vérifier » gardent leur surcoût (CMD-359).
   */
  overchargedHt: Money;
}

/**
 * Commandes des `days` derniers jours avec un écart non traité : bon de livraison lu (dernier scan postérieur au dernier
 * « vu et traité ») ou facture Pennylane rapprochée (tant que cette facture n'a pas été marquée traitée). Centre d'alertes.
 */
export async function supplierGaps(
  ctx: AccessContext,
  establishmentIds: string[],
  asOf: string = today(),
  dbx: DB = defaultDb,
  days = SUPPLIER_ALERT_DAYS,
): Promise<SupplierGap[]> {
  assertPermission(ctx, "purchases.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const O = schema.purchaseOrders;
  const since = addDays(asOf, -days);
  const orders = await dbx
    .select({ order: O, supplierName: schema.suppliers.name, establishmentName: schema.establishments.name })
    .from(O)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, O.establishmentId))
    .where(
      and(
        eq(O.organizationId, ctx.organizationId),
        inArray(O.establishmentId, scope),
        inArray(O.status, ["sent", "confirmed", "received"]),
        sql`coalesce(${O.receivedDate}, ${O.expectedDate}) >= ${since}`,
        sql`(EXISTS (SELECT 1 FROM delivery_note_scans s WHERE s.order_id = ${O.id} AND s.status = 'lu') OR EXISTS (SELECT 1 FROM pennylane_records p WHERE p.establishment_id = ${O.establishmentId} AND p.kind = 'supplier_invoice' AND (p.lines IS NOT NULL OR p.file_lines IS NOT NULL)))`,
      ),
    );
  // Audit performance PERF-07 (v0.642) : bons de livraison, lignes attendues et factures lus une fois pour toutes les
  // commandes (8 requêtes par commande auparavant : 771 requêtes pour le comparatif d'un restaurant).
  const toCheck = orders.map((r) => r.order);
  const [scans, invoices] = await Promise.all([
    prefetchLatestScans(
      ctx,
      toCheck.map((o) => o.id),
      dbx,
    ),
    // Toutes les commandes, même déjà traitées : une facture qui leur appartient ne passe pas à une autre livraison.
    invoicesOfPeriodUnchecked(ctx, toCheck, dbx),
  ]);
  const expected = await prefetchExpected(
    ctx,
    toCheck.filter((o) => scans.get(o.id)?.status === "lu"),
    dbx,
  );
  const out: SupplierGap[] = [];
  for (const r of orders) {
    const o = r.order;
    const base = {
      orderId: o.id,
      orderNumber: o.number,
      establishmentId: o.establishmentId,
      establishmentName: r.establishmentName,
      supplierName: r.supplierName,
    };
    const bl = await deliveryNoteControlUnchecked(ctx, o, dbx, { scans, expected });
    const billed = o.status === "received" ? invoices.get(o.id)!.match : null;
    if (bl.match && bl.match.status === "ecart" && !noteGapsAcknowledged(o, bl.scan))
      out.push({
        ...base,
        source: "bon_de_livraison",
        date: parisDate(bl.scan!.createdAt),
        summary: gapSummary(bl.match),
        gapCount: bl.match.gapCount,
        impactHt: bl.match.impactHt,
        overchargedHt:
          billed && billed.status !== "a_verifier" ? Money.zero() : overchargedHt(gapsLeftByInvoice(bl.match, billed)),
      });
    if (o.status === "received") {
      const pl = invoices.get(o.id)!;
      if (pl.match && pl.match.status === "ecart" && !invoiceGapsAcknowledged(o, pl.invoice))
        out.push({
          ...base,
          source: "pennylane",
          date: pl.invoice!.date ?? asOf,
          summary: `Facture ${pl.invoice!.number ?? ""} : ${gapSummary(pl.match)}`.replace(/\s+/g, " "),
          gapCount: pl.match.gapCount,
          impactHt: pl.match.impactHt,
          overchargedHt: overchargedHt(pl.match),
        });
    }
  }
  return out;
}
