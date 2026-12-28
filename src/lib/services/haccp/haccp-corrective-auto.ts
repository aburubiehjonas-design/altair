/** Écarts HACCP ouverts tout seuls : sondes muettes, relevés et nettoyages manquants, lots périmés. */
import { reglagesPasses, relevesAttendus, rythmeQuotidien } from "@/lib/services/haccp/reglages-passes";
import { aLieu } from "@/lib/format/lieu";
import { serviceDayIs, serviceDayOf, serviceTimeOf } from "@/lib/db/service-day";
import { serviceDay } from "@/lib/haccp/service-time";
import { eq, and, isNull, gte, sql, inArray, lt } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { SERVICE_SPLIT, cleaningDue } from "@/lib/haccp/rules";
import { silentSensorIds } from "@/lib/services/haccp/sensor-watch";
import { SENSOR_SILENT_MINUTES, previousDay } from "@/lib/haccp/automation";
import { countsAsRound } from "@/lib/db/reading-rounds";
import { type OpenInput, CA, openCorrectiveActionTx, parisDay } from "@/lib/services/haccp/haccp-corrective-commun";
import { openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";

const EXPIRED_LOOKBACK_DAYS = 60;

export type AutomationReport = {
  opened: number;
  silent: number;
  missingReadings: number;
  missingCleaning: number;
  expired: number;
};

interface PasseHaccp {
  now: Date;
  today: string;
  /** Journée de service (C01-001) : avant 4 h, l'équipe du soir ferme encore ; la veille n'est jugée qu'à partir de 4 h. */
  yesterday: string;
  dbx: DB;
  suite: ReturnType<typeof chacun>;
  rep: AutomationReport;
  /** Ouvre l'écart s'il ne l'a jamais été ; dit s'il est nouveau. */
  open: (o: OpenInput) => Promise<boolean>;
}

/** Sondes muettes (un écart ouvert à la fois par sonde ; clos sans réparation, un autre le lendemain). */
async function sondesMuettes({ now, today, dbx, suite, rep, open }: PasseHaccp) {
  const sensors = await dbx
    .select({ s: schema.temperatureSensors, eqName: schema.equipment.name, estName: schema.establishments.name })
    .from(schema.temperatureSensors)
    .innerJoin(schema.equipment, eq(schema.equipment.id, schema.temperatureSensors.equipmentId))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.temperatureSensors.establishmentId))
    .where(
      and(
        isNull(schema.temperatureSensors.archivedAt),
        isNull(schema.equipment.archivedAt),
        organisationOuverte(schema.temperatureSensors.organizationId),
        // Frigo dont le suivi est coupé : ses mesures sont refusées, sa sonde n'est pas en panne (C01-224).
        eq(schema.equipment.tempTracked, true),
      ),
    );
  const silentIds = await silentSensorIds(
    dbx,
    sensors.map((x) => x.s),
    now,
  );
  const silentByEst = new Map<string, { org: string; estName: string; items: string[] }>();
  for (const { s, eqName, estName } of sensors) {
    await suite.essayer(
      `sonde ${s.id}`,
      async () => {
        if (!silentIds.has(s.id)) return;
        // C01-173 : une sonde en panne une semaine ouvrait sept écarts à clore. Le premier suffit tant qu'il est ouvert, et
        // que la sonde n'a rien renvoyé depuis (C16-276) : revenue puis de nouveau muette, c'est une autre coupure, à dire.
        const [waiting] = await dbx
          .select({ id: CA.id })
          .from(CA)
          .where(
            and(
              eq(CA.organizationId, s.organizationId),
              eq(CA.source, "sonde_muette"),
              eq(CA.sourceId, s.id),
              isNull(CA.closedAt),
              s.lastSeenAt ? gte(CA.detectedAt, s.lastSeenAt) : undefined,
            ),
          )
          .limit(1);
        if (waiting) return;
        if (
          await open({
            organizationId: s.organizationId,
            establishmentId: s.establishmentId,
            source: "sonde_muette",
            sourceId: s.id,
            dedupKey: `sonde_muette:${s.id}:${today}`,
            title: `Sonde « ${s.name} » (${eqName}) muette`,
            detail: `Aucune mesure reçue depuis plus de ${SENSOR_SILENT_MINUTES / 60} h${s.lastSeenAt ? ` (dernière : ${new Date(s.lastSeenAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })})` : " (jamais reçue)"}. Vérifier la pile, le branchement, le réseau ou la passerelle ; faire les relevés à la main en attendant.`,
            detectedAt: now,
          })
        ) {
          rep.silent++;
          const m = silentByEst.get(s.establishmentId) ?? { org: s.organizationId, estName, items: [] };
          m.items.push(eqName);
          silentByEst.set(s.establishmentId, m);
        }
      },
      s.establishmentId,
    );
  }
  // C16-107 : une sonde qui se tait ne prévenait personne avant la relance des 2 h, alors qu'une coupure de courant arrête
  // la sonde et le frigo. Un message par restaurant : une passerelle en panne fait taire toutes ses sondes à la fois.
  for (const [est, m] of silentByEst)
    await suite.essayer(`établissement ${est}`, () =>
      dbx.transaction(async (tx) => {
        await dispatchNotification(tx, m.org, await membersWith(tx, m.org, "haccp.manage", est), {
          category: "hygiene",
          kind: "sonde_muette",
          title:
            m.items.length === 1
              ? `${m.items[0]} : la sonde n'envoie plus de mesure ${aLieu(m.estName)}`.slice(0, 200)
              : `${m.items.length} sondes n'envoient plus de mesure ${aLieu(m.estName)}`,
          body: `${m.items.length > 1 ? `${m.items.join(", ")}. ` : ""}Rien reçu depuis plus de ${SENSOR_SILENT_MINUTES / 60} h : vérifier que le frigo est alimenté, puis la pile et le réseau. Faire les relevés à la main en attendant.`,
          href: `/haccp/actions-correctives?e=${est}`,
        });
      }),
    );
}

/** Relevés de température de la veille : un écart par établissement et par jour. */
async function relevesManquants({ now, yesterday, dbx, suite, rep, open }: PasseHaccp) {
  const E = schema.equipment,
    R = schema.temperatureReadings;
  const eqs = await dbx
    .select({
      id: E.id,
      org: E.organizationId,
      est: E.establishmentId,
      name: E.name,
      per: E.readingsPerDay,
      // « equipment"."id » écrit en entier (C01-058) : sur une seule table, Drizzle écrit « id » tout court, que la
      // sous-requête prenait pour celui du relevé. Le compte valait toujours 0 et l'écart s'ouvrait chaque jour.
      n: sql<number>`(select count(*)::int from ${R} r where r.equipment_id = "equipment"."id" and r.cancelled_at is null and ${serviceDayIs(sql`r.read_at`, yesterday)} and ${countsAsRound("r")})`,
    })
    .from(E)
    .where(
      and(
        isNull(E.archivedAt),
        eq(E.tempTracked, true),
        organisationOuverte(E.organizationId),
        sql`${serviceDayOf(E.createdAt)} < ${yesterday}::date`,
      ),
    );
  // C01-201 : un frigo passé à 2 relevés, ou réactivé, le matin même n'était pas en défaut la veille.
  const manque = eqs.filter((e) => Number(e.n) < e.per);
  const eqAt = await reglagesPasses(
    dbx,
    [...new Set(manque.map((e) => e.org))],
    "equipment",
    manque.map((e) => e.id),
    yesterday,
  );
  const missingByEst = new Map<string, { org: string; items: string[] }>();
  for (const e of manque) {
    const per = relevesAttendus(
      eqAt(e.id, yesterday, { archivedAt: null, readingsPerDay: e.per, tempTracked: true }),
      yesterday,
    );
    if (Number(e.n) >= per) continue;
    const m = missingByEst.get(e.est) ?? { org: e.org, items: [] };
    m.items.push(`${e.name} (${Number(e.n)}/${per})`);
    missingByEst.set(e.est, m);
  }
  for (const [est, m] of missingByEst) {
    await suite.essayer(`établissement ${est}`, async () => {
      if (!(await openOnDay(dbx, est, yesterday))) return;
      if (
        await open({
          organizationId: m.org,
          establishmentId: est,
          source: "releves_manquants",
          dedupKey: `releves_manquants:${est}:${yesterday}`,
          title: `Relevés de température incomplets le ${yesterday.split("-").reverse().join("/")}`,
          detail: `${m.items.join(", ")}. Un relevé oublié ne se saisit pas après coup : noter la cause et la mesure prise (rappel, sonde, organisation).`,
          detectedAt: now,
        })
      )
        rep.missingReadings++;
    });
  }
}

/** Nettoyage quotidien (« chaque jour », « après chaque service ») non fait la veille. */
async function nettoyagesManquants({ now, yesterday, dbx, suite, rep, open }: PasseHaccp) {
  const T = schema.cleaningTasks,
    Z = schema.cleaningZones,
    C = schema.cleaningRecords;
  const tasks = await dbx
    .select({
      id: T.id,
      org: T.organizationId,
      name: T.name,
      freq: T.frequency,
      est: Z.establishmentId,
      zoneId: Z.id,
      zone: Z.name,
      lastBefore: sql<
        string | null
      >`(select max(${serviceDayOf(sql`c.done_at`)})::text from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayOf(sql`c.done_at`)} < ${yesterday}::date)`,
      onDay: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayIs(sql`c.done_at`, yesterday)})`,
      // HACCP-03 : passage du soir (à partir de 17 h) attendu si quelqu'un était au planning après 18 h ce jour-là.
      evening: sql<number>`(select count(*)::int from ${C} c where c.task_id = ${T.id} and c.cancelled_at is null and ${serviceDayIs(sql`c.done_at`, yesterday)} and ${serviceTimeOf(sql`c.done_at`)} >= ${SERVICE_SPLIT})`,
      eveningShift: sql<boolean>`exists (select 1 from ${schema.shifts} s where s.establishment_id = ${Z.establishmentId} and s.date = ${yesterday}::date and (s.end_time > '18:00' or s.end_time < s.start_time))`,
    })
    .from(T)
    .innerJoin(Z, eq(Z.id, T.zoneId))
    .where(
      and(
        isNull(T.archivedAt),
        isNull(Z.archivedAt),
        organisationOuverte(T.organizationId),
        inArray(T.frequency, ["jour", "service"]),
        sql`${serviceDayOf(T.createdAt)} < ${yesterday}::date`,
      ),
    );
  const cleanByEst = new Map<string, { org: string; items: string[] }>();
  const aJuger = tasks.filter((t) => t.freq === "service" || Number(t.onDay) === 0);
  const cleanOrgs = [...new Set(aJuger.map((t) => t.org))];
  const [taskAt, zoneAt] = await Promise.all([
    reglagesPasses(
      dbx,
      cleanOrgs,
      "cleaning_task",
      aJuger.map((t) => t.id),
      yesterday,
    ),
    reglagesPasses(dbx, cleanOrgs, "cleaning_zone", [...new Set(aJuger.map((t) => t.zoneId))], yesterday),
  ]);
  for (const t of aJuger) {
    const rythme = rythmeQuotidien(
      taskAt(t.id, yesterday, { archivedAt: null, frequency: t.freq }),
      zoneAt(t.zoneId, yesterday, { archivedAt: null }),
      yesterday,
    );
    if (!rythme) continue;
    const eveningMissing = rythme === "service" && Number(t.onDay) > 0 && t.eveningShift && Number(t.evening) === 0;
    if (!eveningMissing && (Number(t.onDay) > 0 || !cleaningDue(t.freq, t.lastBefore, yesterday))) continue;
    const m = cleanByEst.get(t.est) ?? { org: t.org, items: [] };
    m.items.push(`${t.zone} › ${t.name}${eveningMissing ? " (soir)" : ""}`);
    cleanByEst.set(t.est, m);
  }
  for (const [est, m] of cleanByEst) {
    await suite.essayer(`établissement ${est}`, async () => {
      if (!(await openOnDay(dbx, est, yesterday))) return;
      if (
        await open({
          organizationId: m.org,
          establishmentId: est,
          source: "nettoyage_manquant",
          dedupKey: `nettoyage_manquant:${est}:${yesterday}`,
          title: `Nettoyage non enregistré le ${yesterday.split("-").reverse().join("/")}`,
          detail: `${m.items.join(", ")}. Refaire le poste aujourd'hui et noter la cause.`,
          detectedAt: now,
        })
      )
        rep.missingCleaning++;
    });
  }
}

/**
 * Lots à DLC dépassée encore ouverts en stock (la DDM dépassée n'est pas un risque sanitaire : non signalée ici).
 * Seulement les DLC des 60 derniers jours : les lots plus anciens oubliés restent visibles dans Stocks › Dates limites.
 */
async function lotsPerimes({ now, today, dbx, suite, rep, open }: PasseHaccp) {
  const L = schema.stockExpiryLots;
  const lots = await dbx
    .select({
      id: L.id,
      org: L.organizationId,
      est: L.establishmentId,
      exp: L.expiresOn,
      lot: L.lotNumber,
      item: schema.purchaseItems.name,
    })
    .from(L)
    .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, L.itemId))
    .where(
      and(
        isNull(L.closedAt),
        organisationOuverte(L.organizationId),
        eq(L.kind, "dlc"),
        lt(L.expiresOn, today),
        gte(
          L.expiresOn,
          new Date(Date.parse(`${today}T12:00:00Z`) - EXPIRED_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10),
        ),
      ),
    );
  for (const l of lots) {
    await suite.essayer(
      `lot ${l.id}`,
      async () => {
        if (
          await open({
            organizationId: l.org,
            establishmentId: l.est,
            source: "date_limite",
            sourceId: l.id,
            dedupKey: `date_limite:${l.id}`,
            title: `${l.item}${l.lot ? ` (lot ${l.lot})` : ""} : DLC du ${l.exp.split("-").reverse().join("/")} dépassée`,
            detail:
              "Retirer et jeter le produit s'il est encore en stock (déclarer la perte « péremption »), puis clore le lot dans Inventaire › Dates limites. S'il est déjà écoulé, clore le lot « écoulé ».",
            detectedAt: now,
          })
        )
          rep.expired++;
      },
      l.est,
    );
  }
}

/**
 * Une passe de détection (toutes les organisations) : sondes muettes, relevés et nettoyages quotidiens non faits la veille,
 * lots à DLC dépassée encore ouverts. Idempotente : relancer la passe n'ouvre rien de plus.
 * Accès arrêté ou société suspendue : personne ne peut rien noter, aucun écart n'est ouvert à sa charge (C16-166).
 */
export async function runHaccpAutomation(now: Date = new Date(), dbx: DB = defaultDb): Promise<AutomationReport> {
  const suite = chacun("HACCP");
  const rep: AutomationReport = { opened: 0, silent: 0, missingReadings: 0, missingCleaning: 0, expired: 0 };
  const open = async (o: OpenInput) => {
    const before = await dbx
      .select({ id: CA.id })
      .from(CA)
      .where(and(eq(CA.organizationId, o.organizationId), eq(CA.dedupKey, o.dedupKey!)));
    if (before.length) return false;
    await dbx.transaction((tx) => openCorrectiveActionTx(tx, o));
    rep.opened++;
    return true;
  };
  const passe: PasseHaccp = {
    now,
    today: parisDay(now),
    yesterday: previousDay(serviceDay(now)),
    dbx,
    suite,
    rep,
    open,
  };
  await sondesMuettes(passe);
  await relevesManquants(passe);
  await nettoyagesManquants(passe);
  await lotsPerimes(passe);
  suite.conclure();
  return rep;
}
