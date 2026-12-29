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
import { connexionInchangee } from "@/lib/services/core/sync-journal";
import { eq, sql, and, inArray, ne, desc, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import {
  D,
  type DocumentMatch,
  labelSimilarity,
  MATCH_THRESHOLD,
  matchDocument,
  type DocumentLine,
} from "@/lib/finance";
import { type DeliveryNoteMime, type DeliveryNoteRead, readDeliveryNote, AiProviderError } from "@/lib/ai/provider";
import { ocrReadings, OcrError, photoTurn } from "@/lib/ocr/tesseract";
import { parseDeliveryNoteText, readEnough, mergeReadings, withoutLostComma } from "@/lib/ocr/delivery-note-text";
import { type Learned, referenceKey, referencesToLearn } from "@/lib/stock/reference-learning";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { sniffMime } from "@/lib/services/team/employee-commun";
import { aiConnection, type AiBudgetConfig, aiMonthSpend } from "@/lib/services/steering/ai-budget";
import { notify } from "@/lib/services/core/feedback";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { uniqueViolation } from "@/lib/services/platform/platform-catalog-common";
import {
  loadOrder,
  SupplierControlError,
  expectedLines,
  PhotoTurnedError,
  settleGapAlerts,
  isUuid,
  type Order,
  type ExpectedPrefetch,
} from "@/lib/services/purchasing/supplier-control-commun";

/** Photo réduite dans le navigateur avant envoi (limite des formulaires : 5 Mo). */
export const MAX_NOTE_BYTES = 4_500_000;
/** Pages d'un même bon : au-delà, la liste des lignes et la pièce jointe à la réclamation grossiraient sans fin (C13-129). */
export const MAX_NOTE_PAGES = 15;
const TOO_MANY_PAGES = `Un bon de livraison se lit en ${MAX_NOTE_PAGES} pages au plus. Les pages déjà lues sont gardées.`;
const tooManyPages = (note: { pages?: string[] }) => (note.pages?.length ?? 0) + 1 >= MAX_NOTE_PAGES;

/* ───────── Bon de livraison photographié ───────── */

/** Commande en cours et fichier lisible, sinon refus expliqué ; rend le type du fichier. */
function acceptedNote(o: Order, bytes: Uint8Array): DeliveryNoteMime {
  if (o.status === "draft" || o.status === "cancelled")
    throw new SupplierControlError("Le bon de livraison se lit sur une commande envoyée, confirmée ou reçue.");
  if (!bytes.length) throw new SupplierControlError("Fichier vide.");
  if (bytes.length > MAX_NOTE_BYTES)
    throw new SupplierControlError(
      "Fichier trop lourd : 4,5 Mo au maximum (PDF) ; une photo est réduite automatiquement.",
    );
  const mime = sniffMime(bytes) as DeliveryNoteMime | null;
  if (!mime) throw new SupplierControlError("Photo au format JPEG, PNG ou WebP, ou PDF, seulement.");
  return mime;
}

type NoteReading = {
  status: "lu" | "echec";
  error: string | null;
  extracted: (DeliveryNoteRead & { engine?: "ocr" | "ia"; pages?: string[] }) | null;
  cost: string;
  engine: "ocr" | "ia";
};

/** Lecture du bon : ne lève jamais d'erreur, un échec porte son motif. */
async function readNote(
  ctx: AccessContext,
  o: Order,
  bytes: Uint8Array,
  mime: DeliveryNoteMime,
  now: Date,
  dbx: DB,
): Promise<NoteReading> {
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

  let status: NoteReading["status"] = "lu",
    error: string | null = null,
    extracted: NoteReading["extracted"] = null,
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
  return { status, error, extracted, cost, engine };
}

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
  const mime = acceptedNote(o, bytes);
  const previous = nextPage ? await latestScan(ctx, o.id, dbx) : null;
  if (nextPage && (previous?.status !== "lu" || !previous.extracted))
    throw new SupplierControlError("Photographiez d'abord la première page du bon.");
  if (previous?.extracted && tooManyPages(previous.extracted)) throw new SupplierControlError(TOO_MANY_PAGES);
  const read = await readNote(ctx, o, bytes, mime, now, dbx);
  const { status, error, engine, cost } = read;
  let extracted = read.extracted;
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
