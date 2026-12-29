/**
 * Déclencheurs calculés des automatisations (v0.88) : finances (masse salariale au seuil de la règle, food cost au-dessus
 * de l'objectif, écart de stock inexpliqué) et pointage (retard, départ non pointé, heures au-delà du planning).
 * Chaque fonction vérifie elle-même les droits de la personne (hasPermission) et renvoie [] sans le droit : personne ne reçoit
 * ce qu'il ne pourrait pas voir. Comparaisons en Decimal (jamais de flottant) ; donnée absente : « Donnée manquante ».
 * Ce sont des estimations de gestion : jamais présentées comme un résultat comptable (Pennylane reste la comptabilité officielle).
 */
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { D, Money, costOnSide, formatEUR } from "@/lib/finance";
import {
  foodCostKey,
  lateKey,
  missingOutKey,
  overtimeKey,
  ruleMinutes,
  stockGapKey,
  type RuleParams,
  type Situation,
} from "@/lib/automations/rules";
import { fmtMinutes, serviceDay } from "@/lib/team/clock";
import { getOperatingResult, ratioAlertPeriod } from "@/lib/services/steering/reporting";
import { revenueSplit } from "@/lib/services/team/my-money";
import { theoreticalGap, validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { clockDayRowsUnchecked } from "@/lib/services/team/clock-tableaux";
import { closedDaysPeriod } from "@/lib/web/scope";

export type ComputedResult = { items: Situation[]; notes: string[] };

const fr = (v: string) => new D(v).toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",");
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const plusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function names(ctx: AccessContext, ests: string[], dbx: DB) {
  if (!ests.length) return new Map<string, string>();
  const rows = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, ctx.organizationId));
  return new Map(rows.filter((r) => ests.includes(r.id)).map((r) => [r.id, r.name]));
}

/** Une erreur sur un établissement (donnée incohérente) ne bloque pas les autres : elle est notée dans le journal du serveur. */
async function each<T>(ests: string[], f: (id: string) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (const id of ests) {
    try {
      out.push(...(await f(id)));
    } catch (e) {
      console.error("[automatisations] déclencheur", id, e);
    }
  }
  return out;
}

/** Masse salariale / CA des jours clos et vendus du mois au-delà du seuil de la règle (même masquage K-109 que l'alerte). */
async function laborAbove(
  ctx: AccessContext,
  ests: string[],
  thresholdPct: string,
  today: string,
  dbx: DB,
): Promise<Situation[]> {
  if (!canReadResult(ctx)) return [];
  const N = await names(ctx, ests, dbx);
  return each(ests, async (id) => {
    const period = await ratioAlertPeriod(ctx, id, today, dbx);
    if (!period) return [];
    const r = await getOperatingResult(ctx, [id], period, dbx);
    const ratio = r.laborCostRatio;
    if (
      ratio.value === null ||
      r.revenueHt.value === null ||
      ratio.reliability === "none" ||
      !new D(ratio.value).gt(thresholdPct)
    )
      return [];
    const est = r.payrollMethod.detail.find((d) => d.establishmentId === id);
    const hidden = est?.confidential === true;
    const loaded = r.payrollLoaded.value;
    return [
      {
        kind: "masse_salariale",
        severity: "warning",
        title: `${N.get(id) ?? "Établissement"} : masse salariale ${fr(ratio.value)} % du CA (seuil de la règle ${fr(thresholdPct)} %)`,
        detail: [
          hidden
            ? "Montant non communiqué (moins de deux salariés)"
            : loaded
              ? `Masse salariale chargée estimée ${formatEUR(Money.of(loaded))} HT du ${frDay(period.from)} au ${frDay(period.to)}`
              : "Charges « salaires et cotisations » saisies (pas de masse salariale estimée)",
          "estimation, pas la paie",
        ].join(" · "),
        href: `/finance/resultat?e=${id}&from=${period.from}&to=${period.to}`,
      },
    ];
  });
}

/** Food cost des jours clos et vendus du mois au-delà de l'objectif (seuil de la règle, sinon objectif food cost du budget du mois). */
async function foodCostAbove(
  ctx: AccessContext,
  ests: string[],
  params: RuleParams,
  today: string,
  dbx: DB,
): Promise<ComputedResult> {
  const notes: string[] = [];
  if (!canReadResult(ctx)) return { items: [], notes };
  const N = await names(ctx, ests, dbx);
  // Même mois que `ratioAlertPeriod` : les 5 premiers jours, le mois précédent entier.
  const { from } = closedDaysPeriod(today);
  const budgets = params.thresholdPct
    ? []
    : await dbx
        .select({ est: schema.monthlyBudgets.establishmentId, pct: schema.monthlyBudgets.foodCostPct })
        .from(schema.monthlyBudgets)
        .where(
          and(eq(schema.monthlyBudgets.organizationId, ctx.organizationId), eq(schema.monthlyBudgets.month, from)),
        );
  const items = await each(ests, async (id): Promise<Situation[]> => {
    const target = params.thresholdPct ?? budgets.find((b) => b.est === id)?.pct ?? null;
    if (!target) {
      notes.push(
        `${N.get(id) ?? "Établissement"} : objectif coût nourriture non défini : Donnée manquante (budget du mois ou seuil de la règle).`,
      );
      return [];
    }
    const period = await ratioAlertPeriod(ctx, id, today, dbx);
    if (!period) {
      notes.push(`${N.get(id) ?? "Établissement"} : aucune vente connue ce mois-ci : Donnée manquante.`);
      return [];
    }
    const r = await getOperatingResult(ctx, [id], period, dbx);
    // C19-094 : même base que Budget et Mon argent (CA nourriture quand la caisse le distingue).
    const fc = costOnSide(r, await revenueSplit(ctx, [id], period, dbx), "food");
    if (fc.value === null || fc.reliability === "none") {
      notes.push(`${N.get(id) ?? "Établissement"} : coût nourriture du mois : Donnée manquante.`);
      return [];
    }
    if (!new D(fc.value).gt(target)) return [];
    return [
      {
        kind: "food_cost",
        severity: "warning",
        title: `${N.get(id) ?? "Établissement"} : coût nourriture ${fr(fc.value)} % (objectif ${fr(target)} %)`,
        detail: `Du ${frDay(period.from)} au ${frDay(period.to)} · ${params.thresholdPct ? "seuil de la règle" : "objectif du budget"} · estimation de gestion, pas la comptabilité`,
        href: `/finance/budget?e=${id}&m=${from.slice(0, 7)}`,
        occurrenceKey: foodCostKey(id, from),
      },
    ];
  });
  return { items, notes };
}

/** Écart de stock inexpliqué entre les deux derniers inventaires validés, au-delà du montant de la règle (en valeur absolue). */
async function stockGapAbove(
  ctx: AccessContext,
  ests: string[],
  minAmountEur: string | undefined,
  dbx: DB,
): Promise<ComputedResult> {
  const notes: string[] = [];
  if (!hasPermission(ctx, "stock.view")) return { items: [], notes };
  if (!minAmountEur) return { items: [], notes: ["Montant minimal non renseigné : Donnée manquante."] };
  const N = await names(ctx, ests, dbx);
  const min = Money.of(minAmountEur);
  const items = await each(ests, async (id): Promise<Situation[]> => {
    const invs = await validatedInventories(ctx, id, dbx);
    if (invs.length < 2) {
      notes.push(`${N.get(id) ?? "Établissement"} : deux inventaires validés sont nécessaires.`);
      return [];
    }
    const closing = invs[0]!,
      opening = invs.find((i) => i.countDate < closing.countDate);
    if (!opening) return [];
    const g = await theoreticalGap(ctx, opening.id, closing.id, dbx);
    const u = g.figures.unexplained;
    if (u.value === null || u.reliability === "none") {
      notes.push(`${N.get(id) ?? "Établissement"} : écart inexpliqué : Donnée manquante.`);
      return [];
    }
    const v = Money.of(u.value);
    if (!v.amount.abs().gt(min.amount)) return [];
    if (g.salesIncomplete) {
      notes.push(
        `${N.get(id) ?? "Établissement"} : écart de stock non jugé, trop de jours sans ventes reçues entre les deux inventaires.`,
      );
      return [];
    }
    return [
      {
        kind: "ecart_stock",
        severity: "warning",
        title: `${N.get(id) ?? "Établissement"} : écart de stock inexpliqué ${formatEUR(v)} HT`,
        detail: `Entre les inventaires du ${frDay(opening.countDate)} et du ${frDay(closing.countDate)} · seuil de la règle ${formatEUR(min)} · estimation de gestion (ventes × fiches), pas la comptabilité`,
        href: `/stocks/ecarts?e=${id}&debut=${opening.id}&fin=${closing.id}`,
        occurrenceKey: stockGapKey(closing.id),
      },
    ];
  });
  return { items, notes };
}

type ClockTrigger = "retard" | "sortie_manquante" | "heures_sup";

/** Pointage : retard (journée en cours), départ non pointé (veille et journée en cours), heures au-delà du planning (veille). */
async function clockGaps(
  ctx: AccessContext,
  trigger: ClockTrigger,
  ests: string[],
  params: RuleParams,
  now: Date,
  dbx: DB,
): Promise<Situation[]> {
  if (!hasPermission(ctx, "clock.view")) return [];
  const N = await names(ctx, ests, dbx);
  const minutes = ruleMinutes(trigger, params);
  const today = serviceDay(now),
    yesterday = plusDays(today, -1);
  const days = trigger === "retard" ? [today] : trigger === "heures_sup" ? [yesterday] : [yesterday, today];
  return each(ests, async (id) => {
    const out: Situation[] = [];
    for (const day of days) {
      for (const row of await clockDayRowsUnchecked(ctx, id, day, now, dbx)) {
        const g = row.planGaps,
          who = row.employee.name,
          where = `${N.get(id) ?? "Établissement"} · journée du ${frDay(day)}`;
        const href = `/pointeuse?e=${id}&d=${day}`;
        if (trigger === "retard" && g.lateMinutes !== null && g.lateMinutes > minutes) {
          out.push({
            kind: "retard",
            severity: "warning",
            title: `${who} : arrivée ${g.lateMinutes} min après le shift prévu`,
            detail: `${where} · prévu à ${g.lateStart} · seuil de la règle ${minutes} min`,
            href,
            occurrenceKey: lateKey(row.employee.id, day),
          });
        }
        if (trigger === "sortie_manquante" && g.openSession) {
          // Journée passée : le départ manque forcément. Journée en cours : seulement après la fin prévue + délai (sans shift : pas signalé, K-141).
          // Service de nuit qui finit après 5 h : la veille n'est « passée » qu'une fois sa fin prévue dépassée.
          const late = g.plannedEndMinutes === null ? day < today : g.nowMinutes > g.plannedEndMinutes + minutes;
          if (late)
            out.push({
              kind: "sortie_manquante",
              severity: "warning",
              title: `${who} : départ non pointé`,
              detail: `${where}${g.plannedEndMinutes !== null ? "" : " · aucun shift prévu"} · à corriger dans la pointeuse`,
              href,
              occurrenceKey: missingOutKey(row.employee.id, day),
            });
        }
        if (trigger === "heures_sup" && g.overtimeMinutes !== null && g.overtimeMinutes > minutes) {
          out.push({
            kind: "heures_sup",
            severity: "warning",
            title: `${who} : ${fmtMinutes(g.overtimeMinutes)} au-delà du planning`,
            detail: `${where} · pointé ${fmtMinutes(g.workedMinutes)}, prévu ${fmtMinutes(g.plannedMinutes)} · seuil de la règle ${minutes} min · à vérifier, pas un calcul de paie`,
            href,
            occurrenceKey: overtimeKey(row.employee.id, day),
          });
        }
      }
    }
    return out;
  });
}

/** Situations d'un déclencheur calculé, avec les droits de `ctx` (destinataire ou créateur), sur les établissements donnés. */
export async function computedSituations(
  ctx: AccessContext,
  rule: { trigger: string; params: RuleParams },
  ests: string[],
  today: string,
  now: Date,
  dbx: DB = defaultDb,
): Promise<ComputedResult> {
  if (!ests.length) return { items: [], notes: [] };
  switch (rule.trigger) {
    case "masse_salariale":
      return {
        items: rule.params.thresholdPct ? await laborAbove(ctx, ests, rule.params.thresholdPct, today, dbx) : [],
        notes: [],
      };
    case "food_cost":
      return foodCostAbove(ctx, ests, rule.params, today, dbx);
    case "ecart_stock":
      return stockGapAbove(ctx, ests, rule.params.minAmountEur, dbx);
    case "retard":
    case "sortie_manquante":
    case "heures_sup":
      return { items: await clockGaps(ctx, rule.trigger, ests, rule.params, now, dbx), notes: [] };
    default:
      return { items: [], notes: [] };
  }
}
