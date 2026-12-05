/**
 * Flash (cahier des charges V2 §14-18) : quatre messages opérationnels par journée et par établissement
 * (Let's Start 8 h, Avant midi, Flash 16 h, fermeture), préparés automatiquement à partir des modules existants.
 *
 * - Chaque chiffre vient du moteur de son module (ventes importées, budget mensuel, masse salariale estimée, planning,
 *   réservations) et garde sa provenance. Une donnée absente reste « Donnée manquante » : la saisie du manager n'est
 *   proposée qu'en secours, et elle est marquée « Saisie ».
 * - Brouillon enregistré à chaque modification ; validation = instantané figé (chiffres + message) ; le partage est
 *   manuel (copie ou WhatsApp ouvert par le manager) : ALTAIR n'envoie rien tout seul. Réouverture avec motif, auditée.
 * - Droits : lecture « flash.view », saisie « flash.record » ; montants en euros seulement avec « finance.view » et
 *   « sales.view » ; établissement accessible ; organisation filtrée partout.
 */
import { and, desc, eq, gte, inArray, isNull, lte, ne, notInArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, toDecimal, type Figure } from "@/lib/finance";
import { addDaysIso } from "@/lib/reports/period";
import { dailyTarget, ratioTarget } from "@/lib/reports/closing";
import { parisTime } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import {
  FLASH_DEFS, FLASH_KINDS, MANUAL_KEYS, PHOTO_SLOTS, FlashRuleError, buildFlashMessage, figureDisplay, flashState, isFlashKind, manualDisplay,
  normalizeManual, progress, readFlashSettings, type FieldOrigin, type FlashField, type FlashKind, type FlashSettings, type FlashState, type ManualInput, type PhotoSlot,
} from "@/lib/flash/rules";
import { getOperatingResult } from "./reporting";
import { listSalePayments, listSales } from "./sales";
import { getOrganization } from "./structure";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { proofPhoto } from "./photo-proof";

export class FlashError extends Error {}
export { FlashRuleError };

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Status = "brouillon" | "valide" | "partage";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const MANAGER_ROLES = ["owner", "admin", "director", "manager"] as const;

function checkDay(day: string) {
  if (!ISO.test(day) || Number.isNaN(new Date(`${day}T00:00:00Z`).getTime())) throw new FlashError("Date invalide (AAAA-MM-JJ).");
}

/* ───────── Réglages ───────── */

export async function getFlashSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb): Promise<FlashSettings> {
  assertPermission(ctx, "flash.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.flashSettings;
  const [row] = await dbx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId)));
  return readFlashSettings(row?.settings ?? null);
}

export async function saveFlashSettings(ctx: AccessContext, establishmentId: string, input: Record<string, unknown>, dbx: DB = defaultDb): Promise<FlashSettings> {
  assertPermission(ctx, "flash.record");
  assertPermission(ctx, "structure.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const settings = readFlashSettings(input);
  const t = schema.flashSettings;
  await dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId)));
    await tx.insert(t).values({ establishmentId, organizationId: ctx.organizationId, settings: settings as unknown as Record<string, unknown>, updatedBy: ctx.userId, updatedAt: new Date() })
      .onConflictDoUpdate({ target: t.establishmentId, set: { settings: settings as unknown as Record<string, unknown>, updatedBy: ctx.userId, updatedAt: new Date() } });
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.settings", entityType: "establishment", entityId: establishmentId, before: before?.settings ?? null, after: settings });
  });
  return settings;
}

/* ───────── Sources ───────── */

type SaleLine = { ticketRef: string; amountTtc: string; amountHt: string; covers: number | null; soldTime: string | null; service: string | null; category: string | null; product: string | null; tableLabel: string | null; quantity: string | null };

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);

interface SalesSlice { lines: number; untimed: number; ttc: Money; ht: Money; tickets: number; covers: number | null; coversMissingLines: number; ticketRefs: Set<string> }

function slice(lines: SaleLine[], pick: (l: SaleLine) => boolean): SalesSlice {
  const sel = lines.filter(pick);
  const known = sel.filter((l) => l.covers !== null);
  return {
    lines: sel.length, untimed: 0,
    ttc: Money.sum(sel.map((l) => Money.of(l.amountTtc))), ht: Money.sum(sel.map((l) => Money.of(l.amountHt))),
    tickets: new Set(sel.map((l) => l.ticketRef.trim())).size,
    covers: known.length ? known.reduce((a, l) => a + (l.covers ?? 0), 0) : null,
    coversMissingLines: sel.length - known.length,
    ticketRefs: new Set(sel.map((l) => l.ticketRef.trim())),
  };
}

const inWindow = (t: string | null, from: string, to: string) => t !== null && t >= from && t < to;

function isLunch(l: SaleLine, s: FlashSettings) {
  if (l.service) return norm(l.service) === norm(s.lunchService);
  return inWindow(hhmm(l.soldTime), s.lunchFrom, s.lunchTo);
}

interface Ctx2 {
  ctx: AccessContext; est: { id: string; name: string }; day: string; now: Date; settings: FlashSettings; isDemo: boolean; dbx: DB;
  canMoney: boolean; canBudget: boolean; manual: Record<string, string | null>;
}

const SALES_SOURCE = "Ventes importées (fichier de caisse, module Ventes)";
const NO_MONEY = "Votre accès ne comprend pas les ventes et les finances.";
const period = (d: string) => ({ from: d, to: d });

function fig(key: string, label: string, value: string | null, unit: Figure["unit"], o: { formula: string; sources: string[]; status?: Figure["status"]; reliability?: Figure["reliability"]; warnings?: string[]; missing?: string; day: string; isDemo: boolean }): Figure {
  const missing = value === null;
  return {
    key, label, value, unit, status: missing ? "missing" : o.status ?? "real_unvalidated", reliability: missing ? "none" : o.reliability ?? "high",
    formula: o.formula, sources: o.sources, period: period(o.day), lastSyncAt: null, computedAt: new Date().toISOString(), validation: "not_validated", evidence: [],
    warnings: missing ? [o.missing ?? "Aucune donnée.", ...(o.warnings ?? [])] : o.warnings ?? [], isDemo: o.isDemo,
  };
}

/** Champ alimenté par une Figure, avec saisie de secours quand la valeur automatique manque. */
function figureField(c: Ctx2, key: string, label: string, emoji: string, f: Figure | null, o: { origin: FieldOrigin; required: boolean; input?: ManualInput; manualKey?: string; hint?: string }): FlashField {
  const auto = f ? figureDisplay(f) : null;
  if (auto !== null) return { key, label, emoji, origin: o.origin, display: auto, figure: f!, required: o.required };
  const mk = o.manualKey ?? key;
  const manual = o.input ? c.manual[mk] ?? null : null;
  if (manual !== null && o.input) return { key, label, emoji, origin: "manual", display: manualDisplay(o.input, manual), manual, required: o.required, input: o.input, ...(f ? { figure: f } : {}) };
  const today = todayParis(c.now);
  const pending = c.day >= today && o.origin === "sync";
  return { key, label, emoji, origin: o.hint === NO_MONEY ? "unavailable" : pending ? "pending" : o.origin === "sync" ? "unavailable" : o.origin, display: null, required: o.required,
    hint: o.hint ?? f?.warnings[0] ?? "Donnée manquante", ...(o.input ? { input: o.input, manual: null } : {}), ...(f ? { figure: f } : {}) };
}

async function dayLines(c: Ctx2, day: string): Promise<SaleLine[] | null> {
  if (!c.canMoney) return null;
  const rows = await listSales(c.ctx, [c.est.id], period(day), c.dbx);
  return rows.map((r) => ({ ticketRef: r.ticketRef, amountTtc: r.amountTtc, amountHt: r.amountHt, covers: r.covers, soldTime: r.soldTime, service: r.service, category: r.category, product: r.product, tableLabel: r.tableLabel, quantity: r.quantity }));
}

/** CA TTC sur une plage horaire ; null + motif si les ventes n'ont pas d'heure ou n'existent pas encore. */
function windowTtc(c: Ctx2, lines: SaleLine[] | null, from: string, to: string, key: string, label: string): Figure {
  const base = { formula: `Somme des montants TTC des lignes vendues de ${from} à ${to} (heure de vente du fichier de caisse)`, sources: [SALES_SOURCE], day: c.day, isDemo: c.isDemo };
  if (!lines) return fig(key, label, null, "EUR", { ...base, missing: NO_MONEY });
  if (!lines.length) return fig(key, label, null, "EUR", { ...base, missing: "Aucune vente importée pour cette journée (Cashpad n'est pas connecté : import du fichier de caisse)." });
  const untimed = lines.filter((l) => !l.soldTime).length;
  if (untimed) return fig(key, label, null, "EUR", { ...base, missing: `${untimed} ligne(s) de vente sans heure : la plage ${from}-${to} ne peut pas être isolée (format ALTAIR v2 avec la colonne « heure »).` });
  const s = slice(lines, (l) => inWindow(hhmm(l.soldTime), from, to));
  return fig(key, label, s.ttc.round().toFixed(), "EUR", { ...base, status: c.day === todayParis(c.now) ? "provisional" : "real_unvalidated" });
}

/** Responsable(s) de service selon le planning publié : shifts du jour qui couvrent l'heure du Flash, salariés reliés à un compte de direction. */
async function managersOnDuty(c: Ctx2, time: string): Promise<string[]> {
  if (!hasPermission(c.ctx, "team.view")) return [];
  const sh = schema.shifts, e = schema.employees, m = schema.memberships;
  const rows = await c.dbx.select({ first: e.firstName, last: e.lastName, start: sh.startTime, end: sh.endTime })
    .from(sh).innerJoin(e, eq(e.id, sh.employeeId)).innerJoin(m, and(eq(m.userId, e.userId), eq(m.organizationId, c.ctx.organizationId)))
    .where(and(eq(sh.organizationId, c.ctx.organizationId), eq(sh.establishmentId, c.est.id), eq(sh.date, c.day), inArray(m.role, [...MANAGER_ROLES])));
  const covering = rows.filter((r) => (r.start <= r.end ? r.start <= time && time < r.end : time >= r.start || time < r.end));
  const pick = covering.length ? covering : rows;
  return [...new Set(pick.map((r) => r.first))];
}

async function userName(dbx: DB, id: string | null | undefined) {
  if (!id) return null;
  const [u] = await dbx.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, id));
  return u?.n ?? null;
}

async function budgetOf(c: Ctx2) {
  const t = schema.monthlyBudgets;
  const [b] = await c.dbx.select().from(t).where(and(eq(t.organizationId, c.ctx.organizationId), eq(t.establishmentId, c.est.id), eq(t.month, `${c.day.slice(0, 7)}-01`)));
  return b ?? null;
}

/** Objectif CA TTC du jour = objectif HT du jour × (CA TTC ÷ CA HT des 28 jours précédents). */
async function revenueTargets(c: Ctx2) {
  const b = await budgetOf(c);
  const ht = dailyTarget("target.revenue_ht", "Objectif CA HT du jour", b?.revenueHt ?? null, c.day, "EUR", c.isDemo);
  let ttc: Figure;
  const base = { day: c.day, isDemo: c.isDemo, status: "forecast" as const, reliability: "low" as const,
    formula: "objectif HT du jour (budget du mois ÷ jours du mois) × CA TTC ÷ CA HT des 28 jours précédents", sources: ["Budget mensuel (Finance › Budget)", SALES_SOURCE], warnings: ht.warnings };
  if (ht.value === null) ttc = fig("target.revenue_ttc", "Objectif CA TTC du jour", null, "EUR", { ...base, missing: "Aucun objectif de CA saisi pour ce mois (Finance › Budget)." });
  else if (!c.canMoney) ttc = fig("target.revenue_ttc", "Objectif CA TTC du jour", null, "EUR", { ...base, missing: NO_MONEY });
  else {
    const rows = await listSales(c.ctx, [c.est.id], { from: addDaysIso(c.day, -28), to: addDaysIso(c.day, -1) }, c.dbx);
    const sht = Money.sum(rows.map((r) => Money.of(r.amountHt))), sttc = Money.sum(rows.map((r) => Money.of(r.amountTtc)));
    ttc = sht.isZero()
      ? fig("target.revenue_ttc", "Objectif CA TTC du jour", null, "EUR", { ...base, missing: "Aucune vente sur les 28 jours précédents pour convertir l'objectif HT en TTC." })
      : fig("target.revenue_ttc", "Objectif CA TTC du jour", Money.of(toDecimal(ht.value).times(toDecimal(sttc.toFixed())).div(toDecimal(sht.toFixed())).toFixed()).round().toFixed(), "EUR", base);
  }
  return { b, ht, ttc };
}

/* ───────── Champs de chaque Flash ───────── */

async function letsStartFields(c: Ctx2): Promise<FlashField[]> {
  const { b, ht, ttc } = await revenueTargets(c);
  const fields: FlashField[] = [];
  fields.push(figureField(c, "revenue_target_ttc", "Objectif CA TTC du jour", "🎯", c.canMoney ? ttc : null, { origin: "calc", required: true, hint: c.canMoney ? undefined : NO_MONEY }));
  fields.push(figureField(c, "revenue_target_ht", "Objectif CA HT du jour", "🎯", c.canMoney ? ht : null, { origin: "calc", required: false, hint: c.canMoney ? undefined : NO_MONEY }));
  const msMonth = ratioTarget("target.labor_cost_month", "Objectif MS du mois", b?.laborCostPct ?? null, c.day, c.isDemo);
  fields.push(figureField(c, "ms_month_target", "Objectif MS du mois", "🧳", c.canMoney ? msMonth : null, { origin: "calc", required: true, hint: c.canMoney ? undefined : NO_MONEY }));

  // Masse salariale prévisionnelle du jour (planning, contrats) et part de l'objectif de CA HT du jour.
  let payroll: Figure | null = null, payrollPct: Figure | null = null;
  if (c.canMoney) {
    const r = await getOperatingResult(c.ctx, [c.est.id], period(c.day), c.dbx);
    payroll = { ...r.payrollLoaded, key: "labour.payroll_day", label: "Masse salariale prévisionnelle du jour" };
    payrollPct = payroll.value !== null && ht.value !== null && !toDecimal(ht.value).isZero()
      ? fig("labour.payroll_day_pct", "MS prévisionnelle / objectif CA HT", toDecimal(payroll.value).div(toDecimal(ht.value)).times(100).toDecimalPlaces(1).toFixed(1), "percent",
        { formula: "masse salariale chargée estimée du jour ÷ objectif CA HT du jour × 100", sources: payroll.sources, status: "forecast", reliability: "low", day: c.day, isDemo: c.isDemo })
      : fig("labour.payroll_day_pct", "MS prévisionnelle / objectif CA HT", null, "percent", { formula: "masse salariale ÷ objectif CA HT", sources: [], day: c.day, isDemo: c.isDemo, missing: payroll.value === null ? payroll.warnings[0] : "Aucun objectif de CA pour ce jour." });
  }
  fields.push(figureField(c, "payroll_forecast", "MS prévisionnelle du jour", "👥", payroll, { origin: "calc", required: false, hint: c.canMoney ? undefined : NO_MONEY }));

  // Objectif MS du jour : valeur saisie par le manager ; sinon ALTAIR propose la MS prévisionnelle en % de l'objectif.
  const proposal = payrollPct?.value ?? msMonth.value ?? null;
  const set = c.manual.ms_day_target ?? null;
  fields.push({ key: "ms_day_target", label: "Objectif MS du jour", emoji: "📌", origin: set !== null ? "manual" : "pending", display: manualDisplay("percent", set), required: true,
    input: "percent", manual: set, proposal, restricted: !c.canBudget,
    hint: set !== null ? undefined : proposal !== null ? `Proposition : ${proposal.replace(".", ",")} % (${payrollPct?.value ? "MS prévisionnelle du jour" : "objectif du mois"}). À valider.` : "Aucune proposition possible : objectif du mois et planning absents." });

  fields.push({ key: "weather", label: "Météo", emoji: "🌤️", origin: "unavailable", display: null, required: false,
    hint: "Aucune source de prévision météo connectée pour l'instant (intégration à étudier)." });
  fields.push({ key: "comment", label: "Commentaire", emoji: "💬", origin: c.manual.comment ? "manual" : "pending", display: c.manual.comment ?? null, required: false, input: "text", manual: c.manual.comment ?? null });
  return fields;
}

async function avantMidiFields(c: Ctx2): Promise<FlashField[]> {
  const lines = await dayLines(c, c.day);
  const ca = windowTtc(c, lines, c.settings.morningFrom, c.settings.morningTo, "sales.morning_ttc", `CA TTC de ${c.settings.morningFrom.replace(":", "h")} à ${c.settings.morningTo.replace(":", "h")}`);
  return [
    figureField(c, "morning_ttc", ca.label, "💰", ca, { origin: "sync", required: true, input: c.canMoney ? "eur" : undefined, hint: c.canMoney ? undefined : NO_MONEY }),
    { key: "special_name", label: "Plat du jour", emoji: "🍽️", origin: c.manual.special_name ? "manual" : "pending", display: c.manual.special_name ?? null, required: false, input: "text", manual: c.manual.special_name ?? null,
      hint: "Facultatif : visible sur la photo de l'ardoise." },
    { key: "special_price", label: "Prix", emoji: "💶", origin: c.manual.special_price ? "manual" : "pending", display: manualDisplay("eur", c.manual.special_price), required: false, input: "eur", manual: c.manual.special_price ?? null },
    { key: "comment", label: "Commentaire", emoji: "💬", origin: c.manual.comment ? "manual" : "pending", display: c.manual.comment ?? null, required: false, input: "text", manual: c.manual.comment ?? null },
  ];
}

async function flash16Fields(c: Ctx2): Promise<FlashField[]> {
  const s = c.settings;
  const lines = await dayLines(c, c.day);
  const base = { sources: [SALES_SOURCE], day: c.day, isDemo: c.isDemo, status: (c.day === todayParis(c.now) ? "provisional" : "real_unvalidated") as Figure["status"] };
  const scope = `service « ${s.lunchService} » de la caisse, sinon heure de vente de ${s.lunchFrom} à ${s.lunchTo}`;
  let lunch: SalesSlice | null = null, why: string | null = null;
  if (!lines) why = NO_MONEY;
  else if (!lines.length) why = "Aucune vente importée pour cette journée (Cashpad n'est pas connecté : import du fichier de caisse).";
  else {
    const unknown = lines.filter((l) => !l.service && !l.soldTime).length;
    if (unknown) why = `${unknown} ligne(s) de vente sans service ni heure : le midi ne peut pas être isolé (format ALTAIR v2).`;
    else lunch = slice(lines, (l) => isLunch(l, s));
  }
  const coversWarn = lunch && lunch.coversMissingLines ? [`${lunch.coversMissingLines} ligne(s) du midi sans couverts : couverts et couvert moyen peut-être sous-estimés.`] : [];
  const ca = fig("sales.lunch_ttc", "CA midi TTC", lunch ? lunch.ttc.round().toFixed() : null, "EUR", { ...base, formula: `Somme des montants TTC des ventes du midi (${scope}), groupes compris`, missing: why ?? undefined });
  const covers = fig("sales.lunch_covers", "Couverts", lunch && lunch.covers !== null ? String(lunch.covers) : null, "count", { ...base, formula: "Somme des couverts des tickets du midi", warnings: coversWarn, missing: why ?? "Aucun couvert renseigné dans les ventes du midi." });
  const tm = fig("sales.lunch_avg_ticket", "TM TTC", lunch && lunch.tickets ? lunch.ttc.div(String(lunch.tickets)).round().toFixed() : null, "EUR", { ...base, formula: "CA midi TTC ÷ nombre de tickets du midi (définition Cashpad à confirmer)", missing: why ?? "Aucun ticket au midi." });
  const cm = fig("sales.lunch_avg_cover", "CM TTC", lunch && lunch.covers ? lunch.ttc.div(String(lunch.covers)).round().toFixed() : null, "EUR_per_cover", { ...base, formula: "CA midi TTC ÷ couverts du midi (définition Cashpad à confirmer)", warnings: coversWarn, missing: why ?? "Aucun couvert renseigné au midi." });

  // Manuel en secours seulement si la caisse ne donne rien.
  const manualCa = c.manual.lunch_ttc ?? null, manualCovers = c.manual.lunch_covers ?? null, manualTickets = c.manual.lunch_tickets ?? null;
  const fields: FlashField[] = [
    figureField(c, "lunch_ttc", "CA midi TTC", "📈", ca, { origin: "sync", required: true, input: c.canMoney ? "eur" : undefined, hint: c.canMoney ? undefined : NO_MONEY }),
    figureField(c, "lunch_covers", "Couverts", "👥", covers, { origin: "sync", required: true, input: c.canMoney ? "count" : undefined, hint: c.canMoney ? undefined : NO_MONEY }),
  ];
  if (!lunch && manualCa) {
    // Ticket moyen et couvert moyen recalculés à partir des saisies de secours (jamais d'un mélange caisse + saisie).
    const tmv = manualTickets && Number(manualTickets) > 0 ? Money.of(manualCa).div(manualTickets).round().toFixed() : null;
    const cmv = manualCovers && Number(manualCovers) > 0 ? Money.of(manualCa).div(manualCovers).round().toFixed() : null;
    fields.push({ key: "lunch_tickets", label: "Tickets du midi", emoji: "🧾", origin: manualTickets ? "manual" : "pending", display: manualDisplay("count", manualTickets), required: false, input: "count", manual: manualTickets, hint: "Pour calculer le ticket moyen." });
    fields.push({ key: "lunch_avg_ticket", label: "TM TTC", emoji: "🎟️", origin: tmv ? "calc" : "pending", display: tmv ? manualDisplay("eur", tmv) : null, required: false, hint: "CA midi ÷ tickets saisis." });
    fields.push({ key: "lunch_avg_cover", label: "CM TTC", emoji: "🥄", origin: cmv ? "calc" : "pending", display: cmv ? manualDisplay("eur", cmv) : null, required: false, hint: "CA midi ÷ couverts saisis." });
  } else {
    fields.push(figureField(c, "lunch_avg_ticket", "TM TTC", "🎟️", tm, { origin: "calc", required: false, hint: c.canMoney ? undefined : NO_MONEY }));
    fields.push(figureField(c, "lunch_avg_cover", "CM TTC", "🥄", cm, { origin: "calc", required: false, hint: c.canMoney ? undefined : NO_MONEY }));
  }

  // Groupes : CA des tickets repérés par le mot « groupe » réglé (sous-total du CA midi, jamais ajouté), participants
  // depuis les réservations du midi d'au moins N couverts.
  let groupsTtc: Figure | null = null;
  if (lunch && s.groupKeyword && lines) {
    const kw = norm(s.groupKeyword);
    const refs = new Set(lines.filter((l) => isLunch(l, s) && [l.tableLabel, l.category, l.product].some((x) => norm(x).includes(kw))).map((l) => l.ticketRef.trim()));
    const g = slice(lines, (l) => isLunch(l, s) && refs.has(l.ticketRef.trim()));
    groupsTtc = fig("sales.lunch_groups_ttc", "Groupes TTC", g.ttc.round().toFixed(), "EUR", { ...base, formula: `Tickets du midi dont la table, la catégorie ou le produit contient « ${s.groupKeyword} » ; déjà compris dans le CA midi (jamais ajouté)` });
  }
  fields.push(figureField(c, "groups_ttc", "Groupes TTC", "🚌", groupsTtc, { origin: "sync", required: false, input: c.canMoney ? "eur" : undefined,
    hint: c.canMoney ? (s.groupKeyword ? undefined : "Repérage des groupes dans la caisse non réglé (Flash › Réglages) : saisie possible.") : NO_MONEY }));

  let pax: Figure | null = null;
  if (hasPermission(c.ctx, "reservations.view")) {
    const r = schema.reservations;
    const rows = await c.dbx.select({ covers: r.covers, time: r.time }).from(r).where(and(eq(r.organizationId, c.ctx.organizationId), eq(r.establishmentId, c.est.id), eq(r.day, c.day),
      notInArray(r.status, ["annulee", "no_show"]), gte(r.covers, s.groupMinCovers)));
    const lunchRows = rows.filter((x) => inWindow(x.time, s.lunchFrom, s.lunchTo));
    pax = fig("reservations.lunch_groups_pax", "Groupes (participants)", lunchRows.length ? String(lunchRows.reduce((a, x) => a + x.covers, 0)) : null, "count",
      { day: c.day, isDemo: c.isDemo, formula: `Couverts des réservations du midi d'au moins ${s.groupMinCovers} personnes (hors annulées et absents)`, sources: ["Réservations"], status: "real_unvalidated",
        missing: "Aucune réservation de groupe au midi." });
  }
  fields.push(figureField(c, "groups_pax", "Groupes (participants)", "👥", pax, { origin: "calc", required: false, input: "count" }));

  if (s.goCityEnabled) {
    let go: Figure | null = null;
    if (lunch && s.goCityKeyword && lines) {
      const kw = norm(s.goCityKeyword);
      const pays = await listSalePayments(c.ctx, [c.est.id], period(c.day), c.dbx);
      const payRefs = new Set(pays.filter((p) => norm(p.method).includes(kw)).map((p) => p.ticketRef.trim()));
      const matched = lines.filter((l) => isLunch(l, s) && [l.category, l.product].some((x) => norm(x).includes(kw)));
      const qty = matched.reduce((a, l) => a.plus(l.quantity ? toDecimal(l.quantity) : 1), toDecimal(0));
      const viaPay = [...payRefs].filter((ref) => lunch!.ticketRefs.has(ref) && !matched.some((l) => l.ticketRef.trim() === ref));
      const covByTicket = viaPay.reduce((a, ref) => a + (lines.filter((l) => l.ticketRef.trim() === ref).reduce((x, l) => x + (l.covers ?? 0), 0) || 1), 0);
      go = fig("sales.lunch_go_city", "Go City", qty.plus(covByTicket).toDecimalPlaces(0).toFixed(0), "count", { ...base,
        formula: `Quantité des articles du midi dont le produit ou la catégorie contient « ${s.goCityKeyword} », plus les couverts des tickets payés par ce moyen` });
    }
    fields.push(figureField(c, "go_city", "Go City", "🎟️", go, { origin: "sync", required: false, input: "count",
      hint: s.goCityKeyword ? undefined : "Repérage Go City non réglé (Flash › Réglages) : saisie possible." }));
  }

  if (s.show16hTarget && c.canMoney) {
    const { ttc } = await revenueTargets(c);
    fields.push(figureField(c, "lunch_target", "Objectif CA TTC du jour", "🎯", ttc, { origin: "calc", required: false }));
    const done = ca.value ?? manualCa;
    fields.push({ key: "lunch_target_pct", label: "Objectif atteint (midi)", emoji: "📊", origin: "calc", required: false,
      display: done && ttc.value && !toDecimal(ttc.value).isZero() ? `${toDecimal(done).div(toDecimal(ttc.value)).times(100).toDecimalPlaces(0).toFixed(0)} %` : null,
      hint: "CA midi TTC ÷ objectif CA TTC du jour." });
  }
  if (s.show16hN1 && c.canMoney) {
    const n1Day = addDaysIso(c.day, -364);
    const n1 = await dayLines({ ...c, day: n1Day }, n1Day);
    const n1Lunch = n1 && n1.length && !n1.some((l) => !l.service && !l.soldTime) ? slice(n1, (l) => isLunch(l, s)) : null;
    fields.push(figureField(c, "lunch_n1", "CA midi N-1 (même jour)", "📅", fig("sales.lunch_ttc_n1", "CA midi N-1", n1Lunch && n1Lunch.lines ? n1Lunch.ttc.round().toFixed() : null, "EUR",
      { sources: [SALES_SOURCE], day: n1Day, isDemo: c.isDemo, formula: `CA midi TTC du même jour de la semaine un an avant (${n1Day})`, missing: "Aucune vente du midi importée un an avant." }), { origin: "calc", required: false }));
  }

  fields.push({ key: "comment", label: "Commentaire", emoji: "💬", origin: c.manual.comment ? "manual" : "pending", display: c.manual.comment ?? null, required: true, input: "text", manual: c.manual.comment ?? null,
    hint: "Déroulement du service : le seul champ à écrire." });
  return fields;
}

/* ───────── Lecture ───────── */

async function findReport(dbx: DB | Tx, ctx: AccessContext, establishmentId: string, day: string, kind: FlashKind) {
  const t = schema.flashReports;
  const [r] = await dbx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), eq(t.day, day), eq(t.kind, kind)));
  return r ?? null;
}

async function photoMeta(dbx: DB, ctx: AccessContext, flashId: string | null) {
  if (!flashId) return [];
  const p = schema.flashPhotos;
  return dbx.select({ id: p.id, slot: p.slot, uploadedAt: p.uploadedAt }).from(p).where(and(eq(p.organizationId, ctx.organizationId), eq(p.flashId, flashId), isNull(p.removedAt))).orderBy(desc(p.uploadedAt));
}

export interface FlashDetail {
  kind: FlashKind; label: string; day: string; time: string;
  establishment: { id: string; name: string };
  id: string | null; status: Status | null; state: FlashState; version: number;
  managerName: string | null; onDuty: string[];
  fields: FlashField[];
  photos: (PhotoSlot & { present: boolean; photoId: string | null })[];
  progress: { done: number; total: number; missing: string[] };
  message: string;
  validatedBy: string | null; validatedAt: Date | null; sharedBy: string | null; sharedAt: Date | null; shareChannel: string | null;
  frozen: boolean; canRecord: boolean; isDemo: boolean; ready: boolean;
}

/** Détail d'un Flash : valeurs en direct tant qu'il est en brouillon, instantané figé une fois validé. */
export async function flashDetail(ctx: AccessContext, establishmentId: string, day: string, kind: FlashKind, now: Date = new Date(), dbx: DB = defaultDb): Promise<FlashDetail> {
  assertPermission(ctx, "flash.view");
  checkDay(day);
  if (!isFlashKind(kind)) throw new FlashError("Flash inconnu.");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.flashSettings;
  const [srow] = await dbx.select().from(t).where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId)));
  const settings = readFlashSettings(srow?.settings ?? null);
  const def = FLASH_DEFS[kind];
  const rec = await findReport(dbx, ctx, establishmentId, day, kind);
  const org = await getOrganization(ctx, dbx);
  const time = settings.times[kind];
  const canRecord = hasPermission(ctx, "flash.record");
  const nowDay = todayParis(now), nowTime = parisTime(now);
  const photosRows = await photoMeta(dbx, ctx, rec?.id ?? null);

  const frozen = !!rec && rec.status !== "brouillon" && !!rec.snapshot;
  if (frozen) {
    const snap = rec!.snapshot as unknown as { fields: FlashField[]; photos: FlashDetail["photos"]; managerName: string | null; onDuty: string[] };
    return {
      kind, label: def.label, day, time, establishment: { id: est.id, name: est.name }, id: rec!.id, status: rec!.status as Status,
      state: flashState({ status: rec!.status as Status, complete: true, day, time, nowDay, nowTime }), version: rec!.version,
      managerName: snap.managerName, onDuty: snap.onDuty, fields: snap.fields, photos: snap.photos,
      progress: progress(snap.fields, snap.photos), message: rec!.message ?? "",
      validatedBy: await userName(dbx, rec!.validatedBy), validatedAt: rec!.validatedAt, sharedBy: await userName(dbx, rec!.sharedBy), sharedAt: rec!.sharedAt, shareChannel: rec!.shareChannel,
      frozen: true, canRecord, isDemo: org?.isDemo ?? false, ready: def.ready,
    };
  }

  const c: Ctx2 = {
    ctx, est: { id: est.id, name: est.name }, day, now, settings, isDemo: org?.isDemo ?? false, dbx,
    canMoney: hasPermission(ctx, "finance.view") && hasPermission(ctx, "sales.view"), canBudget: hasPermission(ctx, "budget.manage"),
    manual: (rec?.manual ?? {}) as Record<string, string | null>,
  };
  const fields = kind === "lets_start" ? await letsStartFields(c) : kind === "avant_midi" ? await avantMidiFields(c) : kind === "flash_16h" ? await flash16Fields(c) : [];
  const slots = PHOTO_SLOTS[kind](settings).map((s) => {
    const p = photosRows.find((x) => x.slot === s.slot);
    return { ...s, present: !!p, photoId: p?.id ?? null };
  });
  const onDuty = await managersOnDuty(c, time);
  const managerName = await userName(dbx, ctx.userId);
  const pr = progress(fields, slots);
  return {
    kind, label: def.label, day, time, establishment: { id: est.id, name: est.name }, id: rec?.id ?? null, status: (rec?.status as Status | undefined) ?? null,
    state: def.ready ? flashState({ status: (rec?.status as Status | undefined) ?? null, complete: pr.done === pr.total, day, time, nowDay, nowTime }) : "a_venir",
    version: rec?.version ?? 1, managerName, onDuty, fields, photos: slots, progress: pr,
    message: buildFlashMessage({ kind, establishmentName: est.name, day, managerName, fields, photos: slots }),
    validatedBy: null, validatedAt: null, sharedBy: null, sharedAt: null, shareChannel: null, frozen: false, canRecord, isDemo: c.isDemo, ready: def.ready,
  };
}

/** Les quatre Flash d'une journée (cartes de la page principale). */
export async function flashDay(ctx: AccessContext, establishmentId: string, day: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.view");
  const list: FlashDetail[] = [];
  for (const k of FLASH_KINDS) list.push(await flashDetail(ctx, establishmentId, day, k, now, dbx));
  return list;
}

/* ───────── Écritures ───────── */

async function ensureReport(tx: Tx, ctx: AccessContext, establishmentId: string, day: string, kind: FlashKind) {
  const existing = await findReport(tx, ctx, establishmentId, day, kind);
  if (existing) return existing;
  const t = schema.flashReports;
  await tx.insert(t).values({ organizationId: ctx.organizationId, establishmentId, day, kind, createdBy: ctx.userId, updatedBy: ctx.userId }).onConflictDoNothing();
  return (await findReport(tx, ctx, establishmentId, day, kind))!;
}

function guardWritable(ctx: AccessContext, kind: FlashKind, day: string, now: Date) {
  assertPermission(ctx, "flash.record");
  checkDay(day);
  if (!isFlashKind(kind) || !FLASH_DEFS[kind].ready) throw new FlashError("Ce Flash n'est pas encore disponible.");
  if (day > todayParis(now)) throw new FlashError("Un Flash ne se prépare pas pour une date future.");
}

/**
 * Enregistre le brouillon (saisies du manager). Seules les clés prévues pour ce Flash sont acceptées ; un Flash validé
 * n'est plus modifiable (le rouvrir avec un motif). L'objectif MS du jour ne peut différer de la proposition qu'avec le droit budget.
 */
export async function saveFlashDraft(ctx: AccessContext, input: { establishmentId: string; day: string; kind: FlashKind; manual: Record<string, string | null | undefined> }, now: Date = new Date(), dbx: DB = defaultDb) {
  guardWritable(ctx, input.kind, input.day, now);
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const allowed = MANUAL_KEYS[input.kind];
  const types: Record<string, ManualInput> = { ms_day_target: "percent", comment: "text", morning_ttc: "eur", special_name: "text", special_price: "eur", lunch_ttc: "eur", lunch_covers: "count", lunch_tickets: "count", groups_ttc: "eur", groups_pax: "count", go_city: "count" };
  const clean: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(input.manual)) {
    if (v === undefined) continue;
    if (!allowed.includes(k)) throw new FlashError(`Champ non modifiable : ${k}.`);
    clean[k] = normalizeManual(types[k] ?? "text", v, k);
  }
  if ("ms_day_target" in clean && clean.ms_day_target !== null && !hasPermission(ctx, "budget.manage")) {
    const d = await flashDetail(ctx, input.establishmentId, input.day, input.kind, now, dbx);
    const proposal = d.fields.find((f) => f.key === "ms_day_target")?.proposal ?? null;
    if (proposal === null || toDecimal(proposal).toFixed(1) !== clean.ms_day_target) throw new FlashError("Seule la direction (droit budget) peut fixer un objectif MS du jour différent de la proposition.");
  }
  return dbx.transaction(async (tx) => {
    const rec = await ensureReport(tx, ctx, input.establishmentId, input.day, input.kind);
    if (rec.status !== "brouillon") throw new FlashError("Ce Flash est validé : rouvrez-le avec un motif pour le modifier.");
    const before = rec.manual as Record<string, string | null>;
    const after = { ...before, ...clean };
    const changed = Object.keys(clean).filter((k) => (before[k] ?? null) !== (clean[k] ?? null));
    if (!changed.length) return { id: rec.id, changed: 0 };
    await tx.update(schema.flashReports).set({ manual: after, updatedBy: ctx.userId, updatedAt: now }).where(eq(schema.flashReports.id, rec.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.draft", entityType: "flash_report", entityId: rec.id,
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])), after: Object.fromEntries(changed.map((k) => [k, clean[k] ?? null])) });
    return { id: rec.id, changed: changed.length };
  });
}

export async function addFlashPhoto(ctx: AccessContext, input: { establishmentId: string; day: string; kind: FlashKind; slot: string }, bytes: Uint8Array, now: Date = new Date(), dbx: DB = defaultDb) {
  guardWritable(ctx, input.kind, input.day, now);
  const est = await requireEstablishment(ctx, input.establishmentId, dbx);
  const settings = await getFlashSettings(ctx, est.id, dbx);
  if (!PHOTO_SLOTS[input.kind](settings).some((s) => s.slot === input.slot)) throw new FlashError("Emplacement de photo inconnu pour ce Flash.");
  let p: ReturnType<typeof proofPhoto>;
  try { p = proofPhoto(bytes); } catch (e) { throw new FlashError((e as Error).message); }
  if (!p) throw new FlashError("Aucune photo reçue.");
  return dbx.transaction(async (tx) => {
    const rec = await ensureReport(tx, ctx, est.id, input.day, input.kind);
    if (rec.status !== "brouillon") throw new FlashError("Ce Flash est validé : rouvrez-le avec un motif pour changer une photo.");
    const ph = schema.flashPhotos;
    await tx.update(ph).set({ removedAt: now }).where(and(eq(ph.organizationId, ctx.organizationId), eq(ph.flashId, rec.id), eq(ph.slot, input.slot), isNull(ph.removedAt)));
    const [row] = await tx.insert(ph).values({ organizationId: ctx.organizationId, establishmentId: est.id, flashId: rec.id, slot: input.slot, data: p!.data, mime: p!.mime, uploadedBy: ctx.userId, uploadedAt: now }).returning({ id: ph.id });
    await tx.update(schema.flashReports).set({ updatedBy: ctx.userId, updatedAt: now }).where(eq(schema.flashReports.id, rec.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.photo", entityType: "flash_report", entityId: rec.id, after: { slot: input.slot, photoId: row!.id } });
    return row!;
  });
}

export async function removeFlashPhoto(ctx: AccessContext, photoId: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.record");
  if (!isUuid(photoId)) throw new FlashError("Photo introuvable.");
  return dbx.transaction(async (tx) => {
    const ph = schema.flashPhotos, r = schema.flashReports;
    const [row] = await tx.select({ id: ph.id, est: ph.establishmentId, slot: ph.slot, flashId: ph.flashId, status: r.status }).from(ph).innerJoin(r, eq(r.id, ph.flashId))
      .where(and(eq(ph.id, photoId), eq(ph.organizationId, ctx.organizationId), isNull(ph.removedAt)));
    if (!row) throw new FlashError("Photo introuvable.");
    await requireEstablishment(ctx, row.est, tx as unknown as DB);
    if (row.status !== "brouillon") throw new FlashError("Ce Flash est validé : la photo fait partie de l'historique.");
    await tx.update(ph).set({ removedAt: now }).where(eq(ph.id, photoId));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.photo_remove", entityType: "flash_report", entityId: row.flashId, before: { slot: row.slot, photoId } });
  });
}

/** Photo d'un Flash (lecture « flash.view », établissement accessible). Une photo retirée reste lisible si elle est dans un instantané. */
export async function readFlashPhoto(ctx: AccessContext, photoId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.view");
  if (!isUuid(photoId)) throw new FlashError("Photo introuvable.");
  const ph = schema.flashPhotos;
  const [row] = await dbx.select().from(ph).where(and(eq(ph.id, photoId), eq(ph.organizationId, ctx.organizationId)));
  if (!row) throw new FlashError("Photo introuvable.");
  await requireEstablishment(ctx, row.establishmentId, dbx);
  return { data: row.data, mime: row.mime };
}

/**
 * Valide un Flash : tous les champs et photos obligatoires présents, puis instantané figé (valeurs, provenance, message).
 * Le Flash validé ne change plus, même si la caisse importe des ventes plus tard.
 */
export async function validateFlash(ctx: AccessContext, input: { establishmentId: string; day: string; kind: FlashKind }, now: Date = new Date(), dbx: DB = defaultDb) {
  guardWritable(ctx, input.kind, input.day, now);
  const d = await flashDetail(ctx, input.establishmentId, input.day, input.kind, now, dbx);
  if (d.frozen) throw new FlashError("Ce Flash est déjà validé.");
  if (d.progress.done < d.progress.total) throw new FlashError(`Il manque : ${d.progress.missing.join(", ")}.`);
  const managerName = await userName(dbx, ctx.userId);
  const message = buildFlashMessage({ kind: input.kind, establishmentName: d.establishment.name, day: input.day, managerName, fields: d.fields, photos: d.photos });
  const snapshot = { fields: d.fields, photos: d.photos, managerName, onDuty: d.onDuty, computedAt: now.toISOString() };
  return dbx.transaction(async (tx) => {
    const rec = await ensureReport(tx, ctx, input.establishmentId, input.day, input.kind);
    const t = schema.flashReports;
    const upd = await tx.update(t).set({ status: "valide", snapshot, message, validatedBy: ctx.userId, validatedAt: now, updatedBy: ctx.userId, updatedAt: now })
      .where(and(eq(t.id, rec.id), eq(t.status, "brouillon"))).returning({ id: t.id });
    if (!upd.length) throw new FlashError("Ce Flash vient d'être validé par quelqu'un d'autre.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.validate", entityType: "flash_report", entityId: rec.id,
      after: { kind: input.kind, day: input.day, version: rec.version, values: Object.fromEntries(d.fields.map((f) => [f.key, f.display])), origins: Object.fromEntries(d.fields.map((f) => [f.key, f.origin])) } });
    return { id: rec.id, message };
  });
}

/** Le manager indique avoir partagé le message (copie ou WhatsApp ouvert depuis ALTAIR) : rien n'est envoyé par ALTAIR. */
export async function markFlashShared(ctx: AccessContext, flashId: string, channel: "whatsapp" | "copie", now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.record");
  if (!isUuid(flashId)) throw new FlashError("Flash introuvable.");
  return dbx.transaction(async (tx) => {
    const t = schema.flashReports;
    const [rec] = await tx.select().from(t).where(and(eq(t.id, flashId), eq(t.organizationId, ctx.organizationId)));
    if (!rec) throw new FlashError("Flash introuvable.");
    await requireEstablishment(ctx, rec.establishmentId, tx as unknown as DB);
    if (rec.status === "brouillon") throw new FlashError("Validez le Flash avant de le partager.");
    if (rec.status === "partage") return { id: rec.id, already: true };
    await tx.update(t).set({ status: "partage", sharedBy: ctx.userId, sharedAt: now, shareChannel: channel }).where(and(eq(t.id, rec.id), ne(t.status, "partage")));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.share", entityType: "flash_report", entityId: rec.id, after: { channel, manual: true } });
    return { id: rec.id, already: false };
  });
}

/** Rouvre un Flash validé ou partagé : motif obligatoire, ancienne version (valeurs et message) gardée au journal d'audit. */
export async function reopenFlash(ctx: AccessContext, flashId: string, reason: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.record");
  if (!isUuid(flashId)) throw new FlashError("Flash introuvable.");
  const why = reason.trim();
  if (why.length < 5) throw new FlashError("Indiquez le motif de la réouverture (5 caractères au moins).");
  return dbx.transaction(async (tx) => {
    const t = schema.flashReports;
    const [rec] = await tx.select().from(t).where(and(eq(t.id, flashId), eq(t.organizationId, ctx.organizationId)));
    if (!rec) throw new FlashError("Flash introuvable.");
    await requireEstablishment(ctx, rec.establishmentId, tx as unknown as DB);
    if (rec.status === "brouillon") throw new FlashError("Ce Flash est déjà en brouillon.");
    await tx.update(t).set({ status: "brouillon", snapshot: null, message: null, validatedBy: null, validatedAt: null, sharedBy: null, sharedAt: null, shareChannel: null,
      version: sql`${t.version} + 1`, updatedBy: ctx.userId, updatedAt: now }).where(eq(t.id, rec.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "flash.reopen", entityType: "flash_report", entityId: rec.id,
      before: { status: rec.status, version: rec.version, message: rec.message, validatedBy: rec.validatedBy, validatedAt: rec.validatedAt, sharedAt: rec.sharedAt, snapshot: rec.snapshot },
      after: { status: "brouillon", version: rec.version + 1, reason: why } });
  });
}

/** Historique des Flash validés d'un établissement (plus récents d'abord). */
export async function flashHistory(ctx: AccessContext, establishmentId: string, opts: { from: string; to: string }, dbx: DB = defaultDb) {
  assertPermission(ctx, "flash.view");
  checkDay(opts.from); checkDay(opts.to);
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.flashReports, u = schema.users;
  return dbx.select({ id: t.id, day: t.day, kind: t.kind, status: t.status, version: t.version, validatedAt: t.validatedAt, sharedAt: t.sharedAt, by: u.displayName })
    .from(t).leftJoin(u, eq(u.id, t.validatedBy))
    .where(and(eq(t.organizationId, ctx.organizationId), eq(t.establishmentId, establishmentId), gte(t.day, opts.from), lte(t.day, opts.to), ne(t.status, "brouillon")))
    .orderBy(desc(t.day), t.kind).limit(400);
}

