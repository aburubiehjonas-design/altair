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
import { deNom } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, formatEUR, offerUnitPrice } from "@/lib/finance";
import {
  ACTION_PERMISSION,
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
import { issueSeverityLabel } from "@/lib/ops/rules";
import { loadAccessContext } from "@/lib/services/core/access";
import { dispatchNotification, leavePlan } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { activeMailConfig, enqueueMail, type MailConfig } from "@/lib/services/core/mail";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { pickOffer } from "@/lib/services/purchasing/supplier-offers-lecture";
import { receptionGaps, RECEPTION_ALERT_DAYS } from "@/lib/services/purchasing/orders-controle";
import { suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { type CreditReason } from "@/lib/services/finance/credit-requests-commun";
import { equipmentRegister } from "@/lib/services/compliance/maintenance";
import { listIssues } from "@/lib/services/compliance/maintenance-lecture";
import { parisDate } from "@/lib/team/clock";

type Rule = typeof schema.automationRules.$inferSelect;
const T = schema.automationDrafts,
  O = schema.automationOccurrences;
const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const frDay = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "Donnée manquante");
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
        summary: `${g.establishmentName} · reçue le ${frDay(g.order.receivedDate)} · ${pluriel(lines.length, "ligne")} · ${formatEUR(creditTotal(lines))} HT demandés`,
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
      `/administratif/pannes?e=${est}`,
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
      `/administratif/pannes?e=${est}`,
      `Demande d'intervention : entretien ${deNom(e.name)}`,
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
      const { resting } = await leavePlan(
        tx,
        rule.organizationId,
        told.map((p) => p.id),
        "automatisations",
        !!mailCfg,
      );
      if (told.length)
        await dispatchNotification(
          tx,
          rule.organizationId,
          told.map((p) => p.id),
          {
            category: "automatisations",
            kind: "automatisation",
            title: `${DRAFT_KIND_LABEL[kind]} à valider`,
            body: `${rule.name} · ${b.title}`,
            href,
            bellOnly: [...resting],
          },
        );
      res.notified += told.length;
      if (mailCfg) {
        for (const p of told.filter((x) => !resting.has(x.id))) {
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
