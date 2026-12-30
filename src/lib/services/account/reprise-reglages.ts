/**
 * Nouveau restaurant réglé comme un autre du compte (C07-227) : plan de nettoyage, listes, heures HACCP, refroidissement et
 * horaires types étaient à ressaisir un par un. Seules les parties encore vides sont reprises : rien d'existant n'est changé.
 * Charges et congés (C07-273) : repris seulement au sein d'une même société, leur accord et leur cabinet de paie sont les siens.
 * Ne sont pas repris, parce que propres au lieu : équipements, jours de fermeture, tablettes, comptes reliés, équipe.
 */
import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import type { PackCode } from "@/lib/modules/packs";
import { pluriel } from "@/lib/format/pluriel";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { listEstablishments } from "@/lib/services/account/structure";
import { saveCleaningTask, saveZone } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { saveCoolingMethod } from "@/lib/services/haccp/haccp-cooling";
import { saveHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { savePayrollParameters } from "@/lib/services/team/payroll-cost";
import { saveLeaveSettings } from "@/lib/services/team/leave";
import { serviceDay } from "@/lib/haccp/service-time";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";

export const PARTIES_REPRISES = [
  { code: "nettoyage", label: "Plan de nettoyage", pack: "haccp", permission: "haccp.manage" },
  { code: "listes", label: "Listes d'ouverture et de fermeture", pack: "haccp", permission: "haccp.manage" },
  { code: "heures", label: "Heures des relevés et des rappels", pack: "haccp", permission: "haccp.manage" },
  { code: "refroidissement", label: "Méthodes de refroidissement", pack: "haccp", permission: "haccp.manage" },
  { code: "horaires", label: "Horaires types du planning", pack: "rh", permission: "team.manage" },
  { code: "charges", label: "Charges et repas du personnel", pack: "rh", permission: "budget.manage", societe: true },
  { code: "conges", label: "Décompte des congés", pack: "rh", permission: "team.manage", societe: true },
] as const satisfies readonly {
  code: string;
  label: string;
  pack: PackCode;
  permission: string;
  /** Propre à la société : jamais repris d'une autre. */
  societe?: true;
}[];
export type PartieReprise = (typeof PARTIES_REPRISES)[number]["code"];
export type SourceReprise = {
  id: string;
  name: string;
  parties: { code: PartieReprise; label: string; detail: string }[];
};

type Contenu = Record<PartieReprise, Map<string, string>>;

/** Dernières valeurs connues, champ par champ : une version laisse vide ce qu'elle ne change pas. */
export async function chargesEnVigueur(organizationId: string, dbx: DB) {
  const P = schema.payrollParameters;
  const rows = await dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, organizationId), lte(P.effectiveFrom, serviceDay(new Date()))))
    .orderBy(asc(P.effectiveFrom));
  const out = new Map<
    string,
    { from: string; charge: string | null; repas: string | null; alerte: string | null; heure: string | null }
  >();
  for (const r of rows) {
    const x = out.get(r.establishmentId);
    const retire = (k: string) => (r.clearedObjectives ?? []).includes(k);
    out.set(r.establishmentId, {
      from: r.effectiveFrom,
      charge: r.employerChargePct ?? x?.charge ?? null,
      repas: r.mealValue ?? x?.repas ?? null,
      alerte: r.laborAlertPct ?? (retire("laborAlertPct") ? null : (x?.alerte ?? null)),
      heure: r.minProductivityHt ?? (retire("minProductivityHt") ? null : (x?.heure ?? null)),
    });
  }
  return out;
}
/** 32.00 devient « 32 », 4.2500 devient « 4,25 ». */
const court = (v: string) => (v.includes(".") ? v.replace(/\.?0+$/, "") : v).replace(".", ",");

export const chargesEnClair = (c: {
  charge: string | null;
  repas: string | null;
  alerte: string | null;
  heure: string | null;
}) =>
  [
    c.charge && `charges ${court(c.charge)} %`,
    c.repas && `repas ${court(c.repas)} €`,
    c.alerte && `alerte ${court(c.alerte)} %`,
    c.heure && `${court(c.heure)} € par heure`,
  ]
    .filter(Boolean)
    .join(", ");
export const congesEnClair = (r: { unit: string; rest: boolean }) =>
  `${r.unit === "ouvres" ? "jours ouvrés" : "jours ouvrables"}${r.rest ? ", heures en plus en repos" : ""}`;

/** Ce que chaque restaurant du compte a déjà réglé, en clair. Droits vérifiés par l'appelant. */
async function contenus(organizationId: string, dbx: DB): Promise<Contenu> {
  const Z = schema.cleaningZones,
    T = schema.cleaningTasks,
    L = schema.checklistTemplates,
    H = schema.haccpDaySettings,
    M = schema.coolingMethods,
    S = schema.shiftTemplates;
  const n = sql<number>`count(*)::int`;
  const zones = await dbx
    .select({
      id: Z.establishmentId,
      zones: sql<number>`count(distinct ${Z.id})::int`,
      n: sql<number>`count(${T.id})::int`,
    })
    .from(Z)
    .leftJoin(T, and(eq(T.zoneId, Z.id), isNull(T.archivedAt)))
    .where(and(eq(Z.organizationId, organizationId), isNull(Z.archivedAt)))
    .groupBy(Z.establishmentId);
  const listes = await dbx
    .select({ id: L.establishmentId, n })
    .from(L)
    .where(and(eq(L.organizationId, organizationId), isNull(L.archivedAt)))
    .groupBy(L.establishmentId);
  const heures = await dbx
    .select({ id: H.establishmentId, times: H.readingTimes, due: H.defaultDueBy })
    .from(H)
    .where(eq(H.organizationId, organizationId));
  const methodes = await dbx
    .select({ id: M.establishmentId, n })
    .from(M)
    .where(and(eq(M.organizationId, organizationId), isNull(M.archivedAt)))
    .groupBy(M.establishmentId);
  const horaires = await dbx
    .select({ id: S.establishmentId, n })
    .from(S)
    .where(eq(S.organizationId, organizationId))
    .groupBy(S.establishmentId);
  const V = schema.leaveSettings;
  const conges = await dbx
    .select({ id: V.establishmentId, unit: V.cpUnit, rest: V.overtimeAsRest })
    .from(V)
    .where(eq(V.organizationId, organizationId));
  const charges = await chargesEnVigueur(organizationId, dbx);
  return {
    charges: new Map(
      [...charges].flatMap(([id, c]) => {
        const dit = chargesEnClair(c);
        return dit ? [[id, dit] as const] : [];
      }),
    ),
    conges: new Map(conges.map((r) => [r.id, congesEnClair(r)])),
    nettoyage: new Map(zones.map((r) => [r.id, `${pluriel(r.zones, "zone")}, ${pluriel(r.n, "poste")}`])),
    listes: new Map(listes.map((r) => [r.id, pluriel(r.n, "liste")])),
    heures: new Map(
      heures
        .filter((r) => r.times.length || r.due)
        .map((r) => [r.id, r.times.length ? r.times.join(", ") : `nettoyage avant ${r.due}`]),
    ),
    refroidissement: new Map(methodes.map((r) => [r.id, pluriel(r.n, "méthode")])),
    horaires: new Map(horaires.map((r) => [r.id, pluriel(r.n, "horaire")])),
  };
}

const permises = (ctx: AccessContext, packs: readonly PackCode[]) =>
  PARTIES_REPRISES.filter((p) => packs.includes(p.pack) && hasPermission(ctx, p.permission));

/** Restaurants dont on peut reprendre quelque chose qui manque ici ; vide quand tout est déjà réglé. */
export async function sourcesReprise(
  ctx: AccessContext,
  establishmentId: string,
  packs: readonly PackCode[],
  dbx: DB = defaultDb,
): Promise<SourceReprise[]> {
  assertPermission(ctx, "structure.manage");
  const ici = await requireEstablishment(ctx, establishmentId, dbx);
  const parties = permises(ctx, packs);
  if (!parties.length) return [];
  const autres = (await listEstablishments(ctx, dbx)).filter((r) => r.e.id !== establishmentId);
  if (!autres.length) return [];
  const c = await contenus(ctx.organizationId, dbx);
  const manque = parties.filter((p) => !c[p.code].has(establishmentId));
  const sources = autres.flatMap(({ e }) => {
    const dispo = manque.flatMap((p) => {
      if ("societe" in p && e.companyId !== ici.companyId) return [];
      const detail = c[p.code].get(e.id);
      return detail ? [{ code: p.code, label: p.label, detail }] : [];
    });
    return dispo.length ? [{ id: e.id, name: e.name, parties: dispo }] : [];
  });
  // Le plus complet d'abord : c'est lui que l'écran choisit.
  return sources.sort((a, b) => b.parties.length - a.parties.length);
}

type Copie = (ctx: AccessContext, from: string, to: string, tx: DB) => Promise<void>;

const COPIES: Record<PartieReprise, Copie> = {
  async charges(ctx, from, to, tx) {
    const c = (await chargesEnVigueur(ctx.organizationId, tx)).get(from);
    if (c)
      await savePayrollParameters(
        ctx,
        {
          establishmentId: to,
          effectiveFrom: c.from,
          employerChargePct: c.charge,
          mealValue: c.repas,
          laborAlertPct: c.alerte,
          minProductivityHt: c.heure,
        },
        tx,
      );
  },
  async conges(ctx, from, to, tx) {
    const V = schema.leaveSettings;
    const [r] = await tx
      .select()
      .from(V)
      .where(and(eq(V.organizationId, ctx.organizationId), eq(V.establishmentId, from)));
    if (r)
      await saveLeaveSettings(
        ctx,
        { establishmentId: to, cpUnit: r.cpUnit as "ouvrables" | "ouvres", overtimeAsRest: r.overtimeAsRest },
        tx,
      );
  },
  async nettoyage(ctx, from, to, tx) {
    const Z = schema.cleaningZones,
      T = schema.cleaningTasks;
    const zones = await tx
      .select()
      .from(Z)
      .where(and(eq(Z.organizationId, ctx.organizationId), eq(Z.establishmentId, from), isNull(Z.archivedAt)))
      .orderBy(asc(Z.position), asc(Z.name));
    for (const z of zones) {
      const zone = await saveZone(ctx, null, { establishmentId: to, name: z.name }, tx);
      const tasks = await tx
        .select()
        .from(T)
        .where(and(eq(T.organizationId, ctx.organizationId), eq(T.zoneId, z.id), isNull(T.archivedAt)))
        .orderBy(asc(T.position), asc(T.name));
      for (const t of tasks)
        await saveCleaningTask(
          ctx,
          null,
          {
            zoneId: zone.id,
            name: t.name,
            frequency: t.frequency as Parameters<typeof saveCleaningTask>[2]["frequency"],
            method: t.method,
            dueBy: t.dueBy,
          },
          tx,
        );
    }
  },
  async listes(ctx, from, to, tx) {
    const L = schema.checklistTemplates;
    const rows = await tx
      .select()
      .from(L)
      .where(and(eq(L.organizationId, ctx.organizationId), eq(L.establishmentId, from), isNull(L.archivedAt)))
      .orderBy(asc(L.position), asc(L.name));
    for (const l of rows)
      await saveChecklistTemplate(
        ctx,
        null,
        {
          establishmentId: to,
          name: l.name,
          items: l.items,
          dueBy: l.dueBy ?? undefined,
          moment: l.moment,
          team: l.team,
          photoItems: l.photoItems,
        },
        tx,
      );
  },
  async heures(ctx, from, to, tx) {
    const H = schema.haccpDaySettings;
    const [h] = await tx
      .select()
      .from(H)
      .where(and(eq(H.organizationId, ctx.organizationId), eq(H.establishmentId, from)));
    // Les jours de fermeture restent propres au restaurant : un jour fermé à tort ferait taire tous ses rappels.
    if (h)
      await saveHaccpDaySettings(
        ctx,
        {
          establishmentId: to,
          readingTimes: h.readingTimes,
          alertAfterMinutes: h.alertAfterMinutes,
          defaultDueBy: h.defaultDueBy ?? undefined,
        },
        tx,
      );
  },
  async refroidissement(ctx, from, to, tx) {
    const M = schema.coolingMethods;
    const rows = await tx
      .select()
      .from(M)
      .where(and(eq(M.organizationId, ctx.organizationId), eq(M.establishmentId, from), isNull(M.archivedAt)))
      .orderBy(asc(M.position), asc(M.name));
    // La cellule choisie est celle de l'autre cuisine : elle se choisit sur place.
    for (const m of rows)
      await saveCoolingMethod(
        ctx,
        {
          establishmentId: to,
          name: m.name,
          method: m.method as Parameters<typeof saveCoolingMethod>[1]["method"],
          maxQuantityKg: m.maxQuantityKg,
          container: m.container,
          targetTemp: m.targetTemp,
          maxMinutes: m.maxMinutes,
          checkEveryMinutes: m.checkEveryMinutes,
          steps: m.steps,
        },
        tx,
      );
  },
  async horaires(ctx, from, to, tx) {
    const S = schema.shiftTemplates;
    const rows = await tx
      .select()
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.establishmentId, from)))
      .orderBy(asc(S.position), asc(S.name));
    for (const s of rows)
      await saveShiftTemplate(
        ctx,
        null,
        {
          establishmentId: to,
          name: s.name,
          team: s.team,
          startTime: s.startTime,
          endTime: s.endTime,
          resumeStart: s.resumeStart,
          resumeEnd: s.resumeEnd,
          breakMinutes: s.breakMinutes,
          tag: s.tag,
          color: s.color,
          meals: s.meals,
        },
        tx,
      );
  },
};

/** Reprend les parties choisies, tout ou rien. Une partie réglée entre-temps par un collègue est laissée telle quelle. */
export async function reprendreReglages(
  ctx: AccessContext,
  input: { from: string; to: string; parties: readonly string[] },
  packs: readonly PackCode[],
  dbx: DB = defaultDb,
): Promise<{ from: string; reprises: string[]; haccp: boolean }> {
  assertPermission(ctx, "structure.manage");
  const from = await requireEstablishment(ctx, input.from, dbx);
  const to = await requireEstablishment(ctx, input.to, dbx);
  if (from.id === to.id) throw new DomainError("Choisissez un autre restaurant.");
  if (!input.parties.length) throw new DomainError("Cochez au moins un réglage à reprendre.");
  return dbx.transaction(async (t) => {
    const tx = t as unknown as DB;
    await unSeulGeste(t, `reprise-reglages:${to.id}`);
    const source = (await sourcesReprise(ctx, to.id, packs, tx)).find((s) => s.id === from.id);
    const choisies = source?.parties.filter((p) => input.parties.includes(p.code)) ?? [];
    if (!choisies.length) throw new DomainError("Ces réglages existent déjà ici : rien n'a été changé.");
    for (const p of choisies) await COPIES[p.code](ctx, from.id, to.id, tx);
    const reprises = choisies.map((p) => p.label);
    await writeAudit(t, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "establishment.settings_copy",
      entityType: "establishment",
      entityId: to.id,
      after: { from: from.name, parts: reprises },
    });
    // Nettoyage ou listes repris : ils sont attendus chaque jour, même avant l'ouverture du restaurant.
    return { from: from.name, reprises, haccp: choisies.some((p) => p.code === "nettoyage" || p.code === "listes") };
  });
}
