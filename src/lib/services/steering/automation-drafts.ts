/**
 * Brouillons préparés par les automatisations (v0.88) : bon de commande (produit sous son seuil), demande d'avoir (écart de
 * réception ou de facture), demande d'intervention (panne ouverte ou entretien dépassé).
 *
 * - Préparation (planificateur, sans session) : avec les droits du CRÉATEUR de la règle, relus à chaque passe (aucune
 *   élévation) ; rien n'est créé dans les modules : le brouillon est gardé dans `automation_drafts`.
 * - Idempotence : `automation_occurrences` (unique règle + clé d'occurrence) ; une occurrence écartée ou validée ne revient pas,
 *   ni par la même règle ni par une autre règle de l'organisation (contrôle sous verrou dans la transaction de préparation).
 * - Validation : par une personne qui en a le droit ; l'entité est créée par le service existant AVEC SES DROITS
 *   (commande « Brouillon », demande d'avoir « À envoyer », panne « Prise en charge ») : rien n'est commandé, envoyé ni payé.
 * - Arrêt d'urgence : aucune préparation (vérifié au début de la passe et dans chaque transaction) ; valider ou écarter reste
 *   possible (actions humaines).
 */
import { and, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  PermissionDeniedError,
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  type AccessContext,
} from "@/lib/auth/permissions";
import { D, Money, formatEUR, offerUnitPrice } from "@/lib/finance";
import {
  ACTION_PERMISSION,
  DRAFT_EXPIRY_DAYS,
  DRAFT_KIND_LABEL,
  KIND_PERMISSION,
  actionKind,
  creditOccurrenceKey,
  isDraftAction,
  maintenanceOccurrenceKey,
  reorderAmount,
  stockOccurrenceKey,
  type DraftAction,
  type DraftKind,
} from "@/lib/automations/rules";
import { AutomationError } from "@/lib/automations/errors";
import { issueSeverityLabel } from "@/lib/ops/rules";
import { loadAccessContext } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { activeMailConfig, enqueueMail, type MailConfig } from "@/lib/services/core/mail";
import { stockLevels } from "@/lib/services/purchasing/products";
import { pickOffer } from "@/lib/services/purchasing/supplier-offers";
import { createOrder, receptionGaps, saveOrderDraft, RECEPTION_ALERT_DAYS } from "@/lib/services/purchasing/orders";
import {
  createCreditRequest,
  suggestionsFromOrder,
  CREDIT_REASONS,
  type CreditReason,
} from "@/lib/services/finance/credit-requests";
import { equipmentRegister, listIssues, setIssueStatus } from "@/lib/services/compliance/maintenance";
import { parisDate } from "@/lib/team/clock";

type Rule = typeof schema.automationRules.$inferSelect;
const T = schema.automationDrafts,
  O = schema.automationOccurrences;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const frDay = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "Donnée manquante");
const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const MISSING = "Donnée manquante";

/* ───────── Contenu des brouillons (chaînes décimales, jamais de flottant) ───────── */

export interface PurchaseOrderLine {
  itemId: string;
  name: string;
  unit: string;
  packSize: string | null;
  packLabel: string | null;
  /** Stock et seuils au moment de la préparation (null = Donnée manquante). */
  stock: string | null;
  minStock: string | null;
  targetStock: string | null;
  /** Colis si conditionnement, sinon quantité en unité de stock ; null = à saisir. */
  amount: string | null;
  /** Prix unitaire HT par unité de stock ; null = Donnée manquante (jamais 0). */
  unitPriceHt: string | null;
  priceSource: string | null;
  occurrenceKey: string;
}
export interface PurchaseOrderPayload {
  establishmentId: string;
  supplierId: string | null;
  supplierName: string | null;
  expectedDate: string;
  lines: PurchaseOrderLine[];
}
export interface CreditLine {
  itemId: string | null;
  label: string;
  unit: string;
  category: string;
  reason: CreditReason;
  quantity: string;
  unitPriceHt: string;
  note: string;
}
export interface CreditPayload {
  establishmentId: string;
  supplierId: string;
  supplierName: string;
  purchaseOrderId: string;
  orderNumber: string | null;
  invoiceIds: string[];
  invoiceId: string | null;
  requestDate: string;
  removeFromStock: false;
  lines: CreditLine[];
}
export interface MaintenancePayload {
  establishmentId: string;
  equipmentId: string;
  equipmentName: string;
  issueId: string | null;
  issueTitle: string | null;
  severity: string | null;
  nextDue: string | null;
  servicePartner: string | null;
  servicePhone: string | null;
  text: string;
}
export type DraftPayload = PurchaseOrderPayload | CreditPayload | MaintenancePayload;

/** Total estimé d'un bon de commande : null (« Donnée manquante ») dès qu'une ligne n'a pas de quantité ou de prix. */
export function purchaseOrderTotal(
  lines: Pick<PurchaseOrderLine, "amount" | "unitPriceHt" | "packSize">[],
): Money | null {
  if (!lines.length || lines.some((l) => l.amount === null || l.unitPriceHt === null)) return null;
  return Money.sum(lines.map((l) => Money.of(new D(l.amount!).times(l.packSize ?? "1").times(l.unitPriceHt!)).round()));
}
const creditTotal = (lines: CreditLine[]) =>
  Money.sum(lines.map((l) => Money.of(new D(l.quantity).times(l.unitPriceHt)).round()));

/* ───────── Candidats (calculés avec les droits du créateur) ───────── */

type Built = { title: string; summary: string; payload: DraftPayload };
type Candidate = {
  establishmentId: string;
  kind: DraftKind;
  href: string;
  keys: string[];
  build: (kept: Set<string>) => Built;
};

async function pendingPayloads(ctx: AccessContext, kind: DraftKind, est: string, dbx: DB) {
  return (
    await dbx
      .select({ p: T.payload })
      .from(T)
      .where(
        and(
          eq(T.organizationId, ctx.organizationId),
          eq(T.establishmentId, est),
          eq(T.kind, kind),
          eq(T.status, "pending"),
        ),
      )
  ).map((r) => r.p);
}

async function purchaseOrderCandidates(
  ctx: AccessContext,
  est: string,
  estName: string,
  today: string,
  dbx: DB,
): Promise<Candidate[]> {
  // Seuil de réapprovisionnement réglé (minimum ou stock cible) : un produit sans seuil n'est jamais proposé, même en rupture.
  const low = (await stockLevels(ctx, est, { asOf: today }, dbx)).filter(
    (r) => (r.status === "sous_minimum" || r.status === "rupture") && (r.minStock || r.targetStock),
  );
  if (!low.length) return [];
  // Déjà en commande (brouillon, envoyée, confirmée) dans cet établissement, ou déjà dans un brouillon en attente (toute règle).
  const onOrder = new Set(
    (
      await dbx
        .select({ id: schema.purchaseOrderLines.itemId })
        .from(schema.purchaseOrderLines)
        .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
        .where(
          and(
            eq(schema.purchaseOrders.organizationId, ctx.organizationId),
            eq(schema.purchaseOrders.establishmentId, est),
            inArray(schema.purchaseOrders.status, ["draft", "sent", "confirmed"]),
          ),
        )
    ).map((r) => r.id),
  );
  for (const p of await pendingPayloads(ctx, "purchase_order", est, dbx))
    for (const l of (p as unknown as PurchaseOrderPayload).lines ?? []) onOrder.add(l.itemId);
  const rows = low.filter((r) => !onOrder.has(r.item.id));
  if (!rows.length) return [];
  // Fournisseur : celui du dernier prix, sinon l'unique offre active, sinon « à choisir ».
  const offers = await dbx
    .select({ o: schema.supplierOffers, supplier: schema.suppliers.name })
    .from(schema.supplierOffers)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.supplierOffers.supplierId))
    .where(
      and(
        eq(schema.supplierOffers.organizationId, ctx.organizationId),
        inArray(
          schema.supplierOffers.itemId,
          rows.map((r) => r.item.id),
        ),
        isNull(schema.supplierOffers.archivedAt),
        isNull(schema.suppliers.archivedAt),
      ),
    );
  const suppliers = new Map(
    (
      await dbx
        .select({ id: schema.suppliers.id, name: schema.suppliers.name, archivedAt: schema.suppliers.archivedAt })
        .from(schema.suppliers)
        .where(eq(schema.suppliers.organizationId, ctx.organizationId))
    ).map((s) => [s.id, s]),
  );
  const groups = new Map<string, { supplierId: string | null; lines: PurchaseOrderLine[] }>();
  for (const r of rows) {
    let supplierId: string | null =
      r.price?.supplierId && !suppliers.get(r.price.supplierId)?.archivedAt ? r.price.supplierId : null;
    let price: string | null = supplierId ? r.price!.price : null,
      source: string | null = supplierId ? r.price!.source : null;
    const mine = offers.filter((x) => x.o.itemId === r.item.id);
    const offerPrice = (o: typeof schema.supplierOffers.$inferSelect) =>
      offerUnitPrice(
        { priceHt: o.priceHt, contentQuantity: o.contentQuantity, contentUnit: o.contentUnit },
        r.item.unit,
      )?.toFixed(6) ?? null;
    if (supplierId) {
      // Même règle que les bons de commande (K-122) : l'offre active de ce fournisseur l'emporte sur le dernier prix payé.
      const own = pickOffer(
        mine.filter((x) => x.o.supplierId === supplierId).map((x) => x.o),
        r.item.supplierRef,
      );
      const p = own ? offerPrice(own) : null;
      if (p) {
        price = p;
        source = "offre";
      }
    } else if (mine.length === 1) {
      supplierId = mine[0]!.o.supplierId;
      price = offerPrice(mine[0]!.o);
      source = price ? "offre" : null;
    }
    if (price !== null && !new D(price).gt(0)) {
      price = null;
      source = null;
    }
    const q = reorderAmount({
      quantity: r.levelQuantity,
      minStock: r.minStock,
      targetStock: r.targetStock,
      packSize: r.item.packSize,
    });
    const line: PurchaseOrderLine = {
      itemId: r.item.id,
      name: r.item.name,
      unit: r.item.unit,
      packSize: r.item.packSize,
      packLabel: r.item.packSize ? (r.item.packLabel ?? "colis") : null,
      stock: r.levelQuantity?.toFixed(4) ?? null,
      minStock: r.minStock?.toFixed(4) ?? null,
      targetStock: r.targetStock?.toFixed(4) ?? null,
      amount: q.amount && q.amount.gt(0) ? q.amount.toFixed(4) : null,
      unitPriceHt: price,
      priceSource: source,
      occurrenceKey: stockOccurrenceKey(est, r.item.id, r.lastInflow),
    };
    const k = supplierId ?? "";
    const g = groups.get(k) ?? { supplierId, lines: [] };
    g.lines.push(line);
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => {
    const supplierName = g.supplierId ? (suppliers.get(g.supplierId)?.name ?? null) : null;
    return {
      establishmentId: est,
      kind: "purchase_order" as const,
      href: `/achats/commandes?e=${est}`, // AC-12 : /stocks réservé à l'administration
      keys: g.lines.map((l) => l.occurrenceKey),
      build: (kept: Set<string>): Built => {
        const lines = g.lines.filter((l) => kept.has(l.occurrenceKey));
        const total = purchaseOrderTotal(lines);
        return {
          title: `Bon de commande : ${supplierName ?? "fournisseur à choisir"} (${lines.length} produit${lines.length > 1 ? "s" : ""})`,
          summary: `${estName} · ${lines
            .slice(0, 4)
            .map((l) => l.name)
            .join(
              ", ",
            )}${lines.length > 4 ? "…" : ""} · total estimé ${total ? `${formatEUR(total)} HT` : `: ${MISSING}`}`,
          payload: {
            establishmentId: est,
            supplierId: g.supplierId,
            supplierName,
            expectedDate: plusDays(today, 1),
            lines,
          },
        };
      },
    };
  });
}

async function creditCandidates(ctx: AccessContext, ests: string[], today: string, dbx: DB): Promise<Candidate[]> {
  const gaps = await receptionGaps(ctx, ests, plusDays(today, -RECEPTION_ALERT_DAYS), dbx);
  const out: Candidate[] = [];
  const pendingOrders = new Set<string>();
  for (const est of new Set(gaps.map((g) => g.order.establishmentId)))
    for (const p of await pendingPayloads(ctx, "credit_request", est, dbx))
      pendingOrders.add((p as unknown as CreditPayload).purchaseOrderId);
  for (const g of gaps) {
    if (pendingOrders.has(g.order.id)) continue;
    const s = await suggestionsFromOrder(ctx, g.order.id, dbx);
    if (!s || !s.suggestions.length) continue;
    const invoiceIds = (
      await dbx
        .select({ id: schema.purchaseInvoices.id })
        .from(schema.purchaseInvoices)
        .where(
          and(
            eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
            eq(schema.purchaseInvoices.purchaseOrderId, g.order.id),
            isNull(schema.purchaseInvoices.cancelledAt),
            eq(schema.purchaseInvoices.kind, "invoice"),
          ),
        )
    ).map((r) => r.id);
    const lines: CreditLine[] = s.suggestions.map((x) => ({
      itemId: x.itemId,
      label: x.label,
      unit: x.unit,
      category: x.category,
      reason: x.reason,
      quantity: x.quantity,
      unitPriceHt: x.unitPriceHt,
      note: x.note,
    }));
    const key = creditOccurrenceKey(g.order.id, invoiceIds);
    out.push({
      establishmentId: g.order.establishmentId,
      kind: "credit_request",
      href: `/achats/commandes/${g.order.id}`,
      keys: [key],
      build: () => ({
        title: `Demande d'avoir : ${g.supplierName}${g.order.number ? ` (commande ${g.order.number})` : ""}`,
        summary: `${g.establishmentName} · reçue le ${frDay(g.order.receivedDate)} · ${lines.length} ligne(s) · ${formatEUR(creditTotal(lines))} HT demandés`,
        payload: {
          establishmentId: g.order.establishmentId,
          supplierId: g.order.supplierId,
          supplierName: g.supplierName,
          purchaseOrderId: g.order.id,
          orderNumber: g.order.number,
          invoiceIds,
          invoiceId: invoiceIds.length === 1 ? invoiceIds[0]! : null,
          requestDate: today,
          removeFromStock: false,
          lines,
        },
      }),
    });
  }
  return out;
}

/** Texte d'une demande d'intervention, à envoyer soi-même au prestataire (aucun envoi automatique, K-143). */
export function maintenanceRequestText(x: {
  establishmentName: string;
  equipment: {
    name: string;
    brand: string | null;
    model: string | null;
    serialNumber: string | null;
    warrantyUntil: string | null;
  };
  today: string;
  issue?: { title: string; description: string | null; severity: string; reportedAt: Date } | null;
  nextDue?: string | null;
}) {
  const e = x.equipment;
  const warranty = e.warrantyUntil
    ? e.warrantyUntil >= x.today
      ? `oui, jusqu'au ${frDay(e.warrantyUntil)}`
      : `non (fin le ${frDay(e.warrantyUntil)})`
    : MISSING;
  return [
    `Demande d'intervention : ${e.name}`,
    `Établissement : ${x.establishmentName}`,
    `Équipement : ${e.name} · marque ${e.brand ?? MISSING} · modèle ${e.model ?? MISSING} · n° de série ${e.serialNumber ?? MISSING}`,
    `Sous garantie : ${warranty}`,
    x.issue
      ? `Panne : ${x.issue.title} (${issueSeverityLabel(x.issue.severity)}), signalée le ${frDay(parisDate(x.issue.reportedAt))}`
      : `Entretien prévu le ${frDay(x.nextDue ?? null)} : date dépassée.`,
    x.issue?.description ? `Description : ${x.issue.description}` : null,
    "",
    "Merci de nous proposer un créneau d'intervention.",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

async function maintenanceCandidates(
  ctx: AccessContext,
  est: string,
  estName: string,
  today: string,
  now: Date,
  dbx: DB,
): Promise<Candidate[]> {
  const register = await equipmentRegister(ctx, est, now, dbx);
  const byId = new Map(register.map((r) => [r.equipment.id, r]));
  const pending = (await pendingPayloads(ctx, "maintenance_request", est, dbx)) as unknown as MaintenancePayload[];
  const out: Candidate[] = [];
  const add = (key: string, href: string, title: string, payload: MaintenancePayload) =>
    out.push({
      establishmentId: est,
      kind: "maintenance_request",
      href,
      keys: [key],
      build: () => ({
        title,
        summary: `${estName} · ${payload.servicePartner ?? "prestataire : " + MISSING}${payload.servicePhone ? ` · ${payload.servicePhone}` : ""}`,
        payload,
      }),
    });
  const issues = (await listIssues(ctx, est, { openOnly: true }, dbx)).filter(
    (i) => i.status === "ouvert" && !pending.some((p) => p.issueId === i.id),
  );
  const details = issues.length
    ? await dbx
        .select({ id: schema.maintenanceIssues.id, description: schema.maintenanceIssues.description })
        .from(schema.maintenanceIssues)
        .where(
          inArray(
            schema.maintenanceIssues.id,
            issues.map((i) => i.id),
          ),
        )
    : [];
  for (const i of issues) {
    const r = byId.get(i.equipmentId);
    if (!r) continue;
    const e = r.equipment;
    add(
      maintenanceOccurrenceKey({ issueId: i.id }),
      `/maintenance?e=${est}`,
      `Demande d'intervention : ${e.name} (${i.title})`,
      {
        establishmentId: est,
        equipmentId: e.id,
        equipmentName: e.name,
        issueId: i.id,
        issueTitle: i.title,
        severity: i.severity,
        nextDue: null,
        servicePartner: e.servicePartner,
        servicePhone: e.servicePhone,
        text: maintenanceRequestText({
          establishmentName: estName,
          equipment: e,
          today,
          issue: {
            title: i.title,
            description: details.find((d) => d.id === i.id)?.description ?? null,
            severity: i.severity,
            reportedAt: i.reportedAt,
          },
        }),
      },
    );
  }
  for (const r of register) {
    if (r.due !== "overdue" || !r.nextDue) continue;
    const e = r.equipment;
    if (pending.some((p) => p.equipmentId === e.id && !p.issueId && p.nextDue === r.nextDue)) continue;
    add(
      maintenanceOccurrenceKey({ equipmentId: e.id, nextDue: r.nextDue }),
      `/maintenance?e=${est}`,
      `Demande d'intervention : entretien de ${e.name}`,
      {
        establishmentId: est,
        equipmentId: e.id,
        equipmentName: e.name,
        issueId: null,
        issueTitle: null,
        severity: null,
        nextDue: r.nextDue,
        servicePartner: e.servicePartner,
        servicePhone: e.servicePhone,
        text: maintenanceRequestText({ establishmentName: estName, equipment: e, today, nextDue: r.nextDue }),
      },
    );
  }
  return out;
}

/** Créateur de la règle s'il peut encore préparer ce brouillon (présent, actif, droits) ; sinon null. Droits relus à chaque passe. */
async function creatorContext(rule: Rule, dbx: DB): Promise<AccessContext | null> {
  if (!isDraftAction(rule.action)) return null;
  const [u] = await dbx
    .select({ disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .where(eq(schema.users.id, rule.createdBy));
  if (!u || u.disabledAt) return null;
  const ctx = await loadAccessContext(rule.createdBy, rule.organizationId, dbx);
  if (
    !ctx ||
    !hasPermission(ctx, "automations.manage") ||
    !hasPermission(ctx, ACTION_PERMISSION[rule.action as DraftAction])
  )
    return null;
  return ctx;
}

async function scopeOf(ctx: AccessContext, rule: Pick<Rule, "establishmentId">, dbx: DB) {
  const all = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  const ids = rule.establishmentId
    ? canAccessEstablishment(ctx, rule.establishmentId)
      ? [rule.establishmentId]
      : []
    : all.map((e) => e.id).filter((id) => canAccessEstablishment(ctx, id));
  return all.filter((e) => ids.includes(e.id));
}

async function candidatesFor(
  rule: Rule,
  ctx: AccessContext,
  ests: { id: string; name: string }[],
  today: string,
  now: Date,
  dbx: DB,
): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const kind = actionKind(rule.action as DraftAction);
  if (kind === "credit_request") {
    try {
      out.push(
        ...(await creditCandidates(
          ctx,
          ests.map((e) => e.id),
          today,
          dbx,
        )),
      );
    } catch (e) {
      console.error("[automatisations] avoirs", rule.id, e);
    }
    return out;
  }
  for (const e of ests) {
    try {
      if (kind === "purchase_order") out.push(...(await purchaseOrderCandidates(ctx, e.id, e.name, today, dbx)));
      else out.push(...(await maintenanceCandidates(ctx, e.id, e.name, today, now, dbx)));
    } catch (err) {
      console.error("[automatisations] brouillons", rule.id, e.id, err);
    }
  }
  return out;
}

/* ───────── Préparation (planificateur) ───────── */

export interface PrepareOptions {
  cfg?: MailConfig | null;
  /** Tests : appelé juste avant chaque transaction (simule un arrêt d'urgence pendant la passe). */
  beforeTransaction?: () => Promise<void>;
}

/**
 * Prépare les brouillons d'une règle « préparer » : rien si le créateur n'a plus les droits, n'est plus membre ou est désactivé,
 * ni pendant l'arrêt d'urgence. Une transaction par brouillon : occurrences (ON CONFLICT DO NOTHING), brouillon, journal,
 * cloche des destinataires qui ont le droit de valider, e-mail court facultatif (lien seulement).
 */
export async function prepareDrafts(
  rule: Rule,
  today: string,
  now: Date,
  dbx: DB = defaultDb,
  opts: PrepareOptions = {},
): Promise<{ drafts: number; notified: number; emailed: number; skipped: boolean }> {
  const res = { drafts: 0, notified: 0, emailed: 0, skipped: false };
  const ctx = await creatorContext(rule, dbx);
  if (!ctx) {
    res.skipped = true;
    console.info("[automatisations] règle ignorée (créateur sans droit, désactivé ou absent)", rule.id);
    return res;
  }
  const ests = await scopeOf(ctx, rule, dbx);
  if (!ests.length) {
    res.skipped = true;
    return res;
  }
  const kind = actionKind(rule.action as DraftAction);
  const candidates = await candidatesFor(rule, ctx, ests, today, now, dbx);
  if (!candidates.length) return res;
  // Destinataires prévenus : seulement ceux qui pourraient valider (droit et établissement) ; les autres sont ignorés en silence.
  const people: { id: string; ctx: AccessContext; email: string; name: string }[] = [];
  for (const uid of rule.recipientIds) {
    const p = await loadAccessContext(uid, rule.organizationId, dbx);
    if (!p || !hasPermission(p, KIND_PERMISSION[kind])) continue;
    const [u] = await dbx
      .select({ email: schema.users.email, name: schema.users.displayName, disabledAt: schema.users.disabledAt })
      .from(schema.users)
      .where(eq(schema.users.id, uid));
    if (!u || u.disabledAt) continue;
    people.push({ id: uid, ctx: p, email: u.email, name: u.name });
  }
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, rule.organizationId));
  const cfg = opts.cfg !== undefined ? opts.cfg : org?.isDemo ? null : await activeMailConfig(rule.organizationId, dbx);
  const mailCfg = rule.byEmail && !org?.isDemo ? cfg : null;
  for (const c of candidates) {
    await opts.beforeTransaction?.();
    await dbx.transaction(async (tx) => {
      const [st] = await tx
        .select({ paused: schema.automationSettings.paused })
        .from(schema.automationSettings)
        .where(eq(schema.automationSettings.organizationId, rule.organizationId));
      if (st?.paused) return;
      // Entre règles : verrou par organisation et type, puis les occurrences déjà traitées par une AUTRE règle (brouillon en
      // attente, validé, écarté ou expiré) sont retirées : une situation écartée ne revient pas par une deuxième règle.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`automation-draft|${rule.organizationId}|${kind}`}))`,
      );
      const taken = new Set(
        (
          await tx
            .select({ k: O.occurrenceKey })
            .from(O)
            .where(
              and(eq(O.organizationId, rule.organizationId), inArray(O.occurrenceKey, c.keys), ne(O.ruleId, rule.id)),
            )
        ).map((x) => x.k),
      );
      const keys = c.keys.filter((k) => !taken.has(k));
      if (!keys.length) return;
      const ins = await tx
        .insert(O)
        .values(keys.map((k) => ({ organizationId: rule.organizationId, ruleId: rule.id, occurrenceKey: k })))
        .onConflictDoNothing()
        .returning({ k: O.occurrenceKey });
      if (!ins.length) return;
      const kept = new Set(ins.map((x) => x.k));
      const b = c.build(kept);
      const [d] = await tx
        .insert(T)
        .values({
          organizationId: rule.organizationId,
          establishmentId: c.establishmentId,
          ruleId: rule.id,
          ruleName: rule.name,
          kind,
          title: b.title.slice(0, 200),
          summary: b.summary.slice(0, 500),
          payload: b.payload as unknown as Record<string, unknown>,
          sourceHref: c.href,
          preparedFor: rule.createdBy,
        })
        .returning();
      await tx
        .update(O)
        .set({ draftId: d!.id })
        .where(and(eq(O.ruleId, rule.id), inArray(O.occurrenceKey, [...kept])));
      await writeAudit(tx, {
        organizationId: rule.organizationId,
        userId: rule.createdBy,
        action: "automation.draft_prepare",
        entityType: "automation_draft",
        entityId: d!.id,
        after: {
          ruleId: rule.id,
          kind,
          establishmentId: c.establishmentId,
          occurrenceKeys: [...kept],
          automated: true,
        },
      });
      const href = `/automatisations/brouillons/${d!.id}`;
      const told = people.filter((p) => canAccessEstablishment(p.ctx, c.establishmentId));
      if (told.length)
        await dispatchNotification(
          tx,
          rule.organizationId,
          told.map((p) => p.id),
          {
            category: "automatisations",
            kind: "automatisation",
            title: `${DRAFT_KIND_LABEL[kind]} préparé : à valider`,
            body: `${rule.name} · ${b.title}`,
            href,
          },
        );
      res.notified += told.length;
      if (mailCfg) {
        for (const p of told) {
          const sent = await enqueueMail(
            tx,
            rule.organizationId,
            {
              kind: "automatisation_brouillon",
              to: p.email,
              subject: `${rule.name} : un brouillon attend votre validation`,
              text: `Bonjour ${p.name.split(" ")[0] ?? p.name},\n\nLa règle « ${rule.name} » a préparé un brouillon (${DRAFT_KIND_LABEL[kind].toLowerCase()}). Il attend votre validation : rien n'est commandé ni envoyé tant que personne ne l'a validé.\n\n${mailCfg.appUrl}${href}\n\nCet e-mail est envoyé par une automatisation d'ALTAIR. Pour la modifier ou tout arrêter : ${mailCfg.appUrl}/automatisations\n\n${mailCfg.senderName}`,
            },
            mailCfg,
          );
          if (sent) res.emailed++;
        }
      }
      res.drafts++;
    });
  }
  if (res.drafts)
    await dbx
      .update(schema.automationRules)
      .set({ lastTriggeredAt: now })
      .where(eq(schema.automationRules.id, rule.id));
  return res;
}

/**
 * Aperçu d'une règle « préparer » (aucune écriture) : ce qui serait préparé maintenant, avec les droits du créateur limités
 * aux établissements de la personne qui regarde ; les occurrences déjà traitées par la règle sont retirées.
 */
export async function previewDrafts(viewer: AccessContext, rule: Rule, today: string, now: Date, dbx: DB = defaultDb) {
  const ctx = await creatorContext(rule, dbx);
  if (!ctx)
    return {
      dryRun: true as const,
      items: [] as { kind: DraftKind; title: string; summary: string }[],
      note: "Le créateur de la règle n'a plus les droits nécessaires : rien ne serait préparé.",
    };
  const limited: AccessContext =
    viewer.establishmentIds === null
      ? ctx
      : {
          ...ctx,
          establishmentIds:
            ctx.establishmentIds === null
              ? [...viewer.establishmentIds]
              : ctx.establishmentIds.filter((e) => viewer.establishmentIds!.includes(e)),
        };
  const ests = await scopeOf(limited, rule, dbx);
  const cands = await candidatesFor(rule, limited, ests, today, now, dbx);
  // Occurrences déjà traitées par cette règle ou par une autre (même organisation) : rien ne serait préparé pour elles.
  const allKeys = [...new Set(cands.flatMap((c) => c.keys))];
  const done = new Set(
    allKeys.length
      ? (
          await dbx
            .select({ k: O.occurrenceKey })
            .from(O)
            .where(and(eq(O.organizationId, rule.organizationId), inArray(O.occurrenceKey, allKeys)))
        ).map((r) => r.k)
      : [],
  );
  const items = cands
    .map((c) => ({ c, kept: new Set(c.keys.filter((k) => !done.has(k))) }))
    .filter((x) => x.kept.size)
    .map(({ c, kept }) => {
      const b = c.build(kept);
      return { kind: c.kind, title: b.title, summary: b.summary };
    });
  return { dryRun: true as const, items, note: null };
}

/* ───────── Services utilisateur ───────── */

const allowedKinds = (ctx: AccessContext): DraftKind[] =>
  (Object.keys(KIND_PERMISSION) as DraftKind[]).filter((k) => hasPermission(ctx, KIND_PERMISSION[k]));

function assertCanSeeDrafts(ctx: AccessContext) {
  const kinds = allowedKinds(ctx);
  if (!kinds.length) throw new PermissionDeniedError("purchases.manage");
  return kinds;
}

/** Brouillons visibles : types selon les droits (achats, maintenance), établissements de la personne. */
export async function listDrafts(
  ctx: AccessContext,
  opts: { status?: string; establishmentIds?: string[] } = {},
  dbx: DB = defaultDb,
) {
  const kinds = assertCanSeeDrafts(ctx);
  const status = ["pending", "validated", "discarded", "expired"].includes(opts.status ?? "")
    ? opts.status!
    : "pending";
  let ests: string[] | null = ctx.establishmentIds === null ? null : [...ctx.establishmentIds];
  if (opts.establishmentIds) ests = (ests ?? opts.establishmentIds).filter((e) => opts.establishmentIds!.includes(e));
  if (ests && !ests.length) return [];
  return dbx
    .select({ d: T, establishmentName: schema.establishments.name, decidedByName: schema.users.displayName })
    .from(T)
    .innerJoin(schema.establishments, eq(schema.establishments.id, T.establishmentId))
    .leftJoin(schema.users, eq(schema.users.id, T.decidedBy))
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.status, status),
        inArray(T.kind, kinds),
        ests ? inArray(T.establishmentId, ests) : undefined,
      ),
    )
    .orderBy(desc(T.createdAt))
    .limit(200);
}

/** Nombre de brouillons à valider (badge), 0 sans droit. */
export async function countPendingDrafts(ctx: AccessContext, dbx: DB = defaultDb): Promise<number> {
  const kinds = allowedKinds(ctx);
  if (!kinds.length || (ctx.establishmentIds && !ctx.establishmentIds.length)) return 0;
  const [r] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.status, "pending"),
        inArray(T.kind, kinds),
        ctx.establishmentIds ? inArray(T.establishmentId, [...ctx.establishmentIds]) : undefined,
      ),
    );
  return Number(r?.n ?? 0);
}

/**
 * Brouillons à valider d'un établissement, par type (rapport de fermeture, v0.89). Lecture seule ; types limités aux droits
 * de la personne. Sans droit sur aucun type ou sans accès à l'établissement : liste vide, sans erreur (section masquée).
 * État au moment de l'appel (non historisé, K-147).
 */
export async function pendingDraftsByKind(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<{ kind: DraftKind; label: string; count: number }[]> {
  const kinds = allowedKinds(ctx);
  if (!kinds.length || !isUuid(establishmentId) || !canAccessEstablishment(ctx, establishmentId)) return [];
  const rows = await dbx
    .select({ kind: T.kind, n: sql<number>`count(*)::int` })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        eq(T.status, "pending"),
        inArray(T.kind, kinds),
      ),
    )
    .groupBy(T.kind);
  const n = new Map(rows.map((r) => [r.kind, Number(r.n)]));
  return kinds.map((k) => ({ kind: k, label: DRAFT_KIND_LABEL[k], count: n.get(k) ?? 0 }));
}

/** Types de brouillons visibles avec ce rôle (vide = aucune section « brouillons »). */
export const draftKindsFor = (ctx: AccessContext) => allowedKinds(ctx);

async function loadDraft(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new AutomationError("Brouillon introuvable.", { code: "introuvable" });
  const [d] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!d) throw new AutomationError("Brouillon introuvable.", { code: "introuvable" });
  assertPermission(ctx, KIND_PERMISSION[d.kind as DraftKind]);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return d;
}

/** Détail d'un brouillon, avec la situation actuelle du stock pour un bon de commande (si la personne voit le stock). */
export async function getDraft(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const d = await loadDraft(ctx, id, dbx);
  const [e] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, d.establishmentId));
  const [by] = d.decidedBy
    ? await dbx.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, d.decidedBy))
    : [];
  let live: Map<
    string,
    { stock: string | null; status: string; minStock: string | null; targetStock: string | null }
  > | null = null;
  if (d.kind === "purchase_order" && hasPermission(ctx, "stock.view")) {
    const ids = new Set(((d.payload as unknown as PurchaseOrderPayload).lines ?? []).map((l) => l.itemId));
    live = new Map(
      (await stockLevels(ctx, d.establishmentId, {}, dbx))
        .filter((r) => ids.has(r.item.id))
        .map((r) => [
          r.item.id,
          {
            stock: r.levelQuantity?.toFixed(4) ?? null,
            status: r.status,
            minStock: r.minStock?.toFixed(4) ?? null,
            targetStock: r.targetStock?.toFixed(4) ?? null,
          },
        ]),
    );
  }
  return { draft: d, establishmentName: e?.name ?? "", decidedByName: by?.name ?? null, live };
}

const amountText = (label: string, scale: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s €]/g, "").replace(",", "."))
    .refine((v) => v === "" || new RegExp(`^\\d{1,13}(\\.\\d{1,${scale}})?$`).test(v), `${label} invalide`);
export const validateOverridesSchema = z.object({
  supplierId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Fournisseur invalide"),
  expectedDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide"),
  comment: z
    .string()
    .trim()
    .max(1000)
    .optional()
    .nullable()
    .transform((v) => v || null),
  /** Bon de commande : colis (ou quantité) et prix par produit. */
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid("Produit invalide"),
        amount: amountText("Quantité", 4),
        unitPriceHt: amountText("Prix unitaire HT", 6),
      }),
    )
    .max(300)
    .optional(),
  /** Demande d'avoir : lignes modifiées (même ordre que le brouillon ; quantité vide ou 0 = ligne retirée). */
  creditLines: z
    .array(
      z.object({
        index: z.number().int().min(0),
        quantity: amountText("Quantité", 4),
        unitPriceHt: amountText("Prix unitaire HT", 6),
      }),
    )
    .max(200)
    .optional(),
  removeFromStock: z.boolean().optional(),
});
export type ValidateOverrides = z.input<typeof validateOverridesSchema>;

const CHANGED = "Ce brouillon vient d'être traité : rechargez la page.";

async function lockPending(tx: DB, ctx: AccessContext, id: string) {
  const [row] = await tx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)))
    .for("update");
  if (!row) throw new AutomationError("Brouillon introuvable.", { code: "introuvable" });
  if (row.status !== "pending") throw new AutomationError(CHANGED);
  return row;
}

/**
 * Valide un brouillon : crée l'entité par le service existant, avec les droits de la personne qui valide (tous ses contrôles
 * s'appliquent), dans la même transaction que le changement de statut du brouillon. Rien n'est envoyé au fournisseur.
 */
export async function validateDraft(
  ctx: AccessContext,
  id: string,
  overrides: ValidateOverrides = {},
  opts: { today?: string } = {},
  dbx: DB = defaultDb,
) {
  const before = await loadDraft(ctx, id, dbx);
  if (before.status !== "pending") throw new AutomationError(CHANGED);
  const o = validateOverridesSchema.parse(overrides);
  const today = opts.today ?? parisToday();
  return dbx.transaction(async (rawTx) => {
    const tx = rawTx;
    const d = await lockPending(tx, ctx, id);
    let entityType: string,
      entityId: string,
      href: string,
      extra: { text?: string; tel?: string | null; mailto?: string | null } = {};
    if (d.kind === "purchase_order") {
      const p = d.payload as unknown as PurchaseOrderPayload;
      const supplierId = o.supplierId ?? p.supplierId;
      if (!supplierId) throw new AutomationError("Choisissez le fournisseur avant de valider.");
      const edited = new Map((o.lines ?? []).map((l) => [l.itemId, l]));
      const lines = p.lines
        .map((l, i) => {
          const e = edited.get(l.itemId);
          const amount = e ? e.amount : (l.amount ?? ""),
            price = e ? e.unitPriceHt : (l.unitPriceHt ?? "");
          if (amount === "")
            throw new AutomationError(
              `Ligne ${i + 1} (${l.name}) : quantité manquante (Donnée manquante), saisissez-la ou mettez 0 pour retirer la ligne.`,
            );
          if (new D(amount).isZero()) return null;
          if (price === "" || !new D(price).gt(0))
            throw new AutomationError(
              `Ligne ${i + 1} (${l.name}) : prix unitaire HT manquant (Donnée manquante), saisissez-le avant de valider.`,
            );
          return { itemId: l.itemId, amount, unitPriceHt: price };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (!lines.length) throw new AutomationError("Indiquez au moins une quantité à commander (Donnée manquante).");
      // Pas deux commandes pour le même besoin : verrou par établissement, puis refus si un produit est déjà sur une commande
      // en cours (brouillon, envoyée, confirmée), créée à la main ou par la validation d'un autre brouillon.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`automation-po-validate|${ctx.organizationId}|${d.establishmentId}`}))`,
      );
      const open = new Set(
        (
          await tx
            .select({ id: schema.purchaseOrderLines.itemId })
            .from(schema.purchaseOrderLines)
            .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, schema.purchaseOrderLines.orderId))
            .where(
              and(
                eq(schema.purchaseOrders.organizationId, ctx.organizationId),
                eq(schema.purchaseOrders.establishmentId, d.establishmentId),
                inArray(schema.purchaseOrders.status, ["draft", "sent", "confirmed"]),
                inArray(
                  schema.purchaseOrderLines.itemId,
                  lines.map((l) => l.itemId),
                ),
              ),
            )
        ).map((r) => r.id),
      );
      const already = p.lines.filter((l) => open.has(l.itemId)).map((l) => l.name);
      if (already.length)
        throw new AutomationError(
          `Déjà sur une commande en cours : ${already.slice(0, 5).join(", ")}${already.length > 5 ? "…" : ""}. Mettez 0 pour retirer la ligne, ou écartez ce brouillon.`,
        );
      const expectedDate = o.expectedDate ?? (p.expectedDate >= today ? p.expectedDate : plusDays(today, 1));
      const order = await createOrder(
        ctx,
        {
          establishmentId: d.establishmentId,
          supplierId,
          expectedDate,
          comment: o.comment ?? `Préparé par l'automatisation « ${d.ruleName} »`,
        },
        tx,
      );
      await saveOrderDraft(
        ctx,
        order.id,
        { expectedDate, comment: o.comment ?? `Préparé par l'automatisation « ${d.ruleName} »`, lines },
        tx,
      );
      entityType = "purchase_order";
      entityId = order.id;
      href = `/achats/commandes/${order.id}`;
    } else if (d.kind === "credit_request") {
      const p = d.payload as unknown as CreditPayload;
      let lines = p.lines;
      if (o.creditLines) {
        const ed = new Map(o.creditLines.map((l) => [l.index, l]));
        lines = p.lines
          .map((l, i) => {
            const e = ed.get(i);
            return e ? { ...l, quantity: e.quantity, unitPriceHt: e.unitPriceHt } : l;
          })
          .filter((l) => l.quantity !== "" && new D(l.quantity).gt(0));
      }
      if (!lines.length) throw new AutomationError("Gardez au moins une ligne à demander.");
      if (lines.some((l) => !CREDIT_REASONS.some((r) => r.code === l.reason)))
        throw new AutomationError("Motif invalide.");
      const req = await createCreditRequest(
        ctx,
        {
          establishmentId: d.establishmentId,
          supplierId: p.supplierId,
          requestDate: today,
          purchaseOrderId: p.purchaseOrderId,
          invoiceId: p.invoiceId,
          comment: o.comment ?? `Préparé par l'automatisation « ${d.ruleName} »`,
          removeFromStock: o.removeFromStock ?? false,
          lines: lines.map((l) => ({
            itemId: l.itemId,
            label: l.label,
            unit: l.unit,
            category: l.category,
            reason: l.reason,
            quantity: l.quantity,
            unitPriceHt: l.unitPriceHt,
            note: l.note || null,
          })),
        },
        tx,
      );
      entityType = "credit_request";
      entityId = req.id;
      href = `/achats/avoirs/${req.id}`;
    } else {
      const p = d.payload as unknown as MaintenancePayload;
      if (p.issueId) {
        const [issue] = await tx
          .select({ status: schema.maintenanceIssues.status })
          .from(schema.maintenanceIssues)
          .where(
            and(
              eq(schema.maintenanceIssues.id, p.issueId),
              eq(schema.maintenanceIssues.organizationId, ctx.organizationId),
            ),
          );
        if (issue?.status === "ouvert") await setIssueStatus(ctx, { id: p.issueId, status: "en_cours" }, tx);
        entityType = "maintenance_issue";
        entityId = p.issueId;
      } else {
        assertPermission(ctx, "maintenance.manage");
        entityType = "equipment";
        entityId = p.equipmentId;
      }
      href = `/maintenance?e=${d.establishmentId}`;
      const tel = p.servicePhone ? p.servicePhone.replace(/[^\d+]/g, "") : "";
      extra = {
        text: p.text,
        tel: tel ? `tel:${tel}` : null,
        mailto: `mailto:?subject=${encodeURIComponent(`Demande d'intervention : ${p.equipmentName}`)}&body=${encodeURIComponent(p.text)}`,
      };
    }
    const [after] = await tx
      .update(T)
      .set({
        status: "validated",
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        resultEntityType: entityType,
        resultEntityId: entityId,
      })
      .where(eq(T.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.draft_validate",
      entityType: "automation_draft",
      entityId: id,
      before: { status: d.status },
      after: { status: "validated", resultEntityType: entityType, resultEntityId: entityId },
    });
    return { draft: after!, entityType, entityId, href, ...extra };
  });
}

/** Écarte un brouillon (motif obligatoire) : l'occurrence reste enregistrée, le même brouillon n'est pas reproposé. */
export async function discardDraft(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  await loadDraft(ctx, id, dbx);
  const why = reason.trim();
  if (why.length < 3) throw new AutomationError("Indiquez en quelques mots pourquoi vous écartez ce brouillon.");
  return dbx.transaction(async (rawTx) => {
    const tx = rawTx;
    const d = await lockPending(tx, ctx, id);
    const [after] = await tx
      .update(T)
      .set({ status: "discarded", decidedBy: ctx.userId, decidedAt: new Date(), discardReason: why.slice(0, 500) })
      .where(eq(T.id, id))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "automation.draft_discard",
      entityType: "automation_draft",
      entityId: id,
      before: { status: d.status },
      after: { status: "discarded", reason: why },
    });
    return after!;
  });
}

/** Planificateur : brouillons en attente depuis plus de DRAFT_EXPIRY_DAYS jours → « expiré » (jamais supprimés). Tourne aussi pendant l'arrêt d'urgence (rangement). */
export async function expireStaleDrafts(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  const limit = new Date(now.getTime() - DRAFT_EXPIRY_DAYS * 86_400_000);
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .update(T)
      .set({ status: "expired", decidedAt: now })
      .where(and(eq(T.status, "pending"), lt(T.createdAt, limit)))
      .returning({ id: T.id, organizationId: T.organizationId });
    for (const r of rows)
      await writeAudit(tx, {
        organizationId: r.organizationId,
        userId: null,
        action: "automation.draft_expire",
        entityType: "automation_draft",
        entityId: r.id,
        after: { status: "expired", afterDays: DRAFT_EXPIRY_DAYS },
      });
    return rows.length;
  });
}
