import { rangerParNom } from "@/lib/format/ordre";
import { randomBytes } from "node:crypto";
import { eq, and, or, exists, isNotNull, not, sql, inArray, isNull, asc } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { punchDayCandidates, type ClockKind, longBreakSince, stateAfter, phoneNext, parisHHMM } from "@/lib/team/clock";
import { awayAtStart, expectedShift } from "@/lib/services/team/expected-shifts";
import { forgottenArrival } from "@/lib/team/emargement";
import { mondayOf } from "@/lib/team/planning";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type GeoZone,
  GEOFENCE_MIN_RADIUS_M,
  GEOFENCE_MAX_RADIUS_M,
  validLatLng,
  GEOFENCE_DEFAULT_RADIUS_M,
  checkGeofence,
} from "@/lib/team/geofence";
import {
  qrSettings,
  ClockError,
  punchDay,
  dayEvents,
  hasLoanShift,
  kindSchema,
  myEmployeeFor,
  record,
} from "@/lib/services/team/clock-commun";
import { offlinePunchSignature, punchSignature } from "@/lib/services/team/clock-preuves";
import { recordOfflineEvent } from "@/lib/services/team/clock-hors-ligne";

/* ───────────── Pointage depuis le téléphone (v0.101) ───────────── */

const PHONE_SETTINGS_DEFAULT = {
  phoneEnabled: false,
  zone: null as GeoZone | null,
  autoApply: false,
  autoApplyBy: null as string | null,
  autoAppliedDay: null as string | null,
};

function phoneSettingsOf(r: typeof schema.clockQrSettings.$inferSelect | null) {
  if (!r) return { ...PHONE_SETTINGS_DEFAULT };
  const zone =
    r.geoLat !== null && r.geoLng !== null && r.geoRadiusM !== null
      ? { lat: Number(r.geoLat), lng: Number(r.geoLng), radiusM: r.geoRadiusM }
      : null;
  return {
    phoneEnabled: r.phoneEnabled,
    zone,
    autoApply: r.autoApply,
    autoApplyBy: r.autoApplyBy,
    autoAppliedDay: r.autoAppliedDay,
  };
}

/** Réglages du pointage par téléphone et du report automatique d'un établissement. */
export async function getPhoneSettings(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await qrSettings(ctx.organizationId, establishmentId, dbx);
  const out = phoneSettingsOf(r);
  let autoApplyByName: string | null = null;
  if (out.autoApplyBy) {
    const [u] = await dbx
      .select({ name: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, out.autoApplyBy));
    autoApplyByName = u?.name ?? null;
  }
  return { ...out, autoApplyByName };
}

export const phoneSettingsSchema = z
  .object({
    phoneEnabled: z.boolean(),
    /** Zone facultative : les trois valeurs ensemble, ou aucune. */
    lat: z.number().nullable(),
    lng: z.number().nullable(),
    radiusM: z
      .number()
      .int(`Rayon en mètres entiers`)
      .min(GEOFENCE_MIN_RADIUS_M, `Rayon de ${GEOFENCE_MIN_RADIUS_M} m au moins`)
      .max(GEOFENCE_MAX_RADIUS_M, `Rayon de ${GEOFENCE_MAX_RADIUS_M} m au plus`)
      .nullable(),
    autoApply: z.boolean(),
  })
  .superRefine((v, c) => {
    const set = [v.lat, v.lng].filter((x) => x !== null).length;
    if (set === 1)
      c.addIssue({
        code: "custom",
        path: ["lat"],
        message: "Indiquez la latitude et la longitude, ou aucune des deux.",
      });
    if (set === 2 && !validLatLng({ lat: v.lat!, lng: v.lng! }))
      c.addIssue({ code: "custom", path: ["lat"], message: "Coordonnées invalides." });
  });

/**
 * Active ou coupe le pointage par téléphone, pose ou retire la zone, et le report automatique des heures.
 * Le report automatique agit ensuite avec les droits de la personne qui l'active (elle doit pouvoir gérer le planning).
 */
export async function setPhoneSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof phoneSettingsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "clock.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const v = phoneSettingsSchema.parse(input);
  if (v.autoApply && !hasPermission(ctx, "team.manage"))
    throw new ClockError("Le report automatique demande le droit de gérer le planning.");
  const hasZone = v.lat !== null && v.lng !== null;
  const before = await qrSettings(ctx.organizationId, establishmentId, dbx);
  const t = schema.clockQrSettings;
  const values = {
    phoneEnabled: v.phoneEnabled,
    geoLat: hasZone ? v.lat!.toFixed(6) : null,
    geoLng: hasZone ? v.lng!.toFixed(6) : null,
    geoRadiusM: hasZone ? (v.radiusM ?? GEOFENCE_DEFAULT_RADIUS_M) : null,
    autoApply: v.autoApply,
    // La personne qui (ré)active le report en devient le garant ; le couper efface ce lien.
    autoApplyBy: v.autoApply ? (before?.autoApply && before.autoApplyBy ? before.autoApplyBy : ctx.userId) : null,
    // Report remis en marche : il repart de la veille, sans reprendre les journées où il était coupé exprès.
    ...(v.autoApply && !before?.autoApply ? { autoAppliedDay: null } : {}),
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  await dbx.transaction(async (tx) => {
    await tx
      .insert(t)
      .values({
        establishmentId,
        organizationId: ctx.organizationId,
        enabled: before?.enabled ?? false,
        secret: randomBytes(32).toString("base64url"),
        ...values,
      })
      .onConflictDoUpdate({ target: t.establishmentId, set: values, where: eq(t.organizationId, ctx.organizationId) });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "clock.phone_settings",
      entityType: "establishment",
      entityId: establishmentId,
      before: before ? phoneSettingsOf(before) : null,
      after: {
        phoneEnabled: values.phoneEnabled,
        zone: hasZone ? { radiusM: values.geoRadiusM } : null,
        autoApply: values.autoApply,
      },
    });
  });
}

/**
 * Le compte connecté peut-il pointer avec son téléphone, chez lui ou là où il est prêté aujourd'hui ? Une seule lecture : le
 * cadre de Mon espace la demande à chaque page pour l'onglet « Pointer », et lisait avant tous les pointages du jour.
 */
export async function phoneClockOpen(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const E = schema.employees,
    S = schema.shifts,
    Q = schema.clockQrSettings;
  const [r] = await dbx
    .select({ id: E.id })
    .from(E)
    .innerJoin(
      Q,
      and(
        eq(Q.organizationId, E.organizationId),
        eq(Q.phoneEnabled, true),
        or(
          eq(Q.establishmentId, E.establishmentId),
          exists(
            dbx
              .select({ one: sql`1` })
              .from(S)
              .where(
                and(
                  eq(S.organizationId, E.organizationId),
                  eq(S.employeeId, E.id),
                  eq(S.establishmentId, Q.establishmentId),
                  inArray(S.date, [...new Set(punchDayCandidates(now))]),
                ),
              ),
          ),
        ),
      ),
    )
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.userId, ctx.userId), isNull(E.archivedAt)))
    .limit(1);
  return !!r;
}

/** Fiches salarié du compte connecté et ce qu'il peut pointer depuis son téléphone, établissement par établissement. */
export async function myPhoneClock(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "self.view");
  const mine = await dbx
    .select({ e: schema.employees, est: schema.establishments.name, st: schema.clockQrSettings })
    .from(schema.employees)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .leftJoin(schema.clockQrSettings, eq(schema.clockQrSettings.establishmentId, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .orderBy(asc(schema.establishments.name))
    .then((l) => rangerParNom(l, (x) => x.est));
  const out = [];
  // Même journée et mêmes pointages que `record` : service de nuit fini après 5 h, pointages hors ligne en attente compris.
  // Sinon l'écran propose « Arrivée » et le serveur la refuse.
  const publishedShifts = (employeeId: string, establishmentId: string, day: string) => {
    const S = schema.shifts,
      W = schema.planningWeeks;
    return dbx
      .select({ id: S.id, startTime: S.startTime, endTime: S.endTime, breakMinutes: S.breakMinutes })
      .from(S)
      .innerJoin(W, and(eq(W.establishmentId, S.establishmentId), eq(W.weekStart, mondayOf(day))))
      .where(
        and(
          eq(S.organizationId, ctx.organizationId),
          eq(S.establishmentId, establishmentId),
          eq(S.employeeId, employeeId),
          eq(S.date, day),
          isNotNull(W.publishedAt),
          sql`(${W.publishedTeams} is null or ${S.team} = any(${W.publishedTeams}))`,
          expectedShift(),
          not(awayAtStart()),
        ),
      );
  };
  const stateOf = async (employeeId: string, establishmentId: string) => {
    const scoped = { ...ctx, establishmentIds: [establishmentId] };
    const day = await punchDay(scoped, establishmentId, employeeId, now, null, dbx);
    const ev = await dayEvents(scoped, establishmentId, [day], dbx, employeeId);
    const lastEvent = ev[ev.length - 1];
    const last = (lastEvent?.kind ?? null) as ClockKind | null;
    return {
      state: stateAfter(last),
      ...phoneNext(last, day, now),
      since: lastEvent ? parisHHMM(lastEvent.at) : null,
      longBreak: last && lastEvent ? longBreakSince({ kind: last, at: lastEvent.at }, now) : null,
      // Rien d'ouvert : son service publié a-t-il commencé depuis longtemps ?
      forgottenIn:
        last && last !== "out"
          ? null
          : forgottenArrival({
              shifts: await publishedShifts(employeeId, establishmentId, day),
              last: last && lastEvent ? { kind: last, at: lastEvent.at } : null,
              now,
            }),
      today: ev.map((x) => ({ kind: x.kind as ClockKind, time: parisHHMM(x.at), source: x.source })),
    };
  };
  for (const { e, est, st } of mine) {
    const settings = phoneSettingsOf(st);
    out.push({
      employeeId: e.id,
      firstName: e.firstName,
      establishmentId: e.establishmentId,
      establishmentName: est,
      phoneEnabled: settings.phoneEnabled,
      zone: settings.zone ? { radiusM: settings.zone.radiusM } : null,
      qrEnabled: st?.enabled ?? false,
      ...(await stateOf(e.id, e.establishmentId)),
      loan: false,
    });
  }
  // Audit RH du 21/12 (RH-19) : un salarié prêté pointe aussi par téléphone dans le restaurant où il a un shift ce jour-là.
  if (mine.length) {
    const homes = new Set(mine.map((m) => m.e.establishmentId));
    const loans = await dbx
      .selectDistinct({
        employeeId: schema.shifts.employeeId,
        establishmentId: schema.shifts.establishmentId,
        name: schema.establishments.name,
        st: schema.clockQrSettings,
      })
      .from(schema.shifts)
      .innerJoin(schema.establishments, eq(schema.establishments.id, schema.shifts.establishmentId))
      .leftJoin(schema.clockQrSettings, eq(schema.clockQrSettings.establishmentId, schema.shifts.establishmentId))
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          inArray(
            schema.shifts.employeeId,
            mine.map((m) => m.e.id),
          ),
          inArray(schema.shifts.date, [...new Set(punchDayCandidates(now))]),
        ),
      );
    for (const l of loans) {
      if (!l.employeeId || homes.has(l.establishmentId) || out.some((o) => o.establishmentId === l.establishmentId))
        continue;
      const me = mine.find((m) => m.e.id === l.employeeId)!.e;
      // Le shift existe seulement si le prêt est permis (même société, vérifié à la création du shift).
      if (!(await hasLoanShift(ctx, me.id, l.establishmentId, now, dbx))) continue;
      const settings = phoneSettingsOf(l.st);
      out.push({
        employeeId: me.id,
        firstName: me.firstName,
        establishmentId: l.establishmentId,
        establishmentName: l.name,
        phoneEnabled: settings.phoneEnabled,
        zone: settings.zone ? { radiusM: settings.zone.radiusM } : null,
        qrEnabled: l.st?.enabled ?? false,
        ...(await stateOf(me.id, l.establishmentId)),
        loan: true,
      });
    }
  }
  return out;
}

const phonePunchSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  kind: kindSchema,
  position: z.object({ lat: z.number(), lng: z.number(), accuracy: z.number() }).nullable(),
});

/**
 * Pointage depuis le téléphone du salarié, connecté à son espace : heure du serveur. Si l'établissement a posé une zone,
 * la position du téléphone doit s'y trouver (seules la distance et la précision sont gardées).
 */
export async function punchPhone(
  ctx: AccessContext,
  input: z.input<typeof phonePunchSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = phonePunchSchema.parse(input);
  const sign = punchSignature(signature);
  if (!sign) throw new ClockError("Signature obligatoire pour pointer.");
  const found = await myEmployeeFor(ctx, v.establishmentId, now, dbx);
  if (!found)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement, et vous n'y avez pas de shift aujourd'hui : voyez votre responsable.",
    );
  const e = found.e;
  const settings = phoneSettingsOf(await qrSettings(ctx.organizationId, v.establishmentId, dbx));
  if (!settings.phoneEnabled)
    throw new ClockError("Le pointage par téléphone n'est pas activé dans cet établissement : pointez sur la borne.");
  let geo: { distanceM: number; accuracyM: number } | null = null;
  if (settings.zone) {
    const verdict = checkGeofence(settings.zone, v.position);
    if (!verdict.ok) {
      // Le refus est tracé (sans la position) : le responsable voit les tentatives hors zone.
      await writeAudit(dbx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.phone_refused",
        entityType: "employee",
        entityId: e.id,
        after: { kind: v.kind, reason: verdict.reason, distanceM: verdict.distanceM, accuracyM: verdict.accuracyM },
      });
      throw new ClockError(verdict.message);
    }
    geo = { distanceM: verdict.distanceM, accuracyM: verdict.accuracyM };
  }
  // Le compte du salarié n'a pas forcément accès à l'établissement en gestion : la vérification porte sur sa fiche.
  return record(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind,
    now,
    dbx,
    "telephone",
    { signature: sign },
    geo,
  );
}

const phoneOfflineSchema = phonePunchSchema.extend({
  at: z.string().datetime({ offset: true, message: "Heure incomplète : écrivez-la comme 14:30." }),
  /** Avance (+) ou retard (-) de l'heure d'ALTAIR sur celle du téléphone, mesuré à l'envoi. */
  ecartMs: z.number().finite().default(0),
});

/** En dessous, l'écart vient de la durée d'envoi : l'heure du téléphone est gardée telle quelle. */
const ECART_MIN_MS = 60_000;

/**
 * Audit performance PERF-17 (v0.643) : pointage du téléphone fait sans réseau, envoyé au retour du réseau. Mêmes
 * contrôles que `punchPhone` (fiche du salarié, téléphone activé, zone avec la position prise au moment du geste,
 * signature), mais heure du téléphone : enregistré « à valider » par un responsable, comme un pointage hors ligne de borne.
 */
export async function punchPhoneOffline(
  ctx: AccessContext,
  input: z.input<typeof phoneOfflineSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  signature: Uint8Array | null = null,
) {
  assertNotAssistance((m) => new ClockError(m));
  assertPermission(ctx, "self.view");
  const v = phoneOfflineSchema.parse(input);
  const { sign, abimee } = offlinePunchSignature(signature);
  if (!sign && !abimee) throw new ClockError("Signature obligatoire pour pointer.");
  // Téléphone mal réglé : en avance, son pointage était refusé (« dans le futur ») et perdu ; en retard, gardé à une
  // heure fausse. La borne corrigeait déjà la sienne (tour 58).
  const ecart = Math.abs(v.ecartMs) >= ECART_MIN_MS ? Math.round(v.ecartMs) : 0;
  const at = new Date(new Date(v.at).getTime() + ecart);
  // Salarié prêté : le shift du jour du geste, pas du jour où le téléphone retrouve le réseau.
  const found = await myEmployeeFor(ctx, v.establishmentId, at, dbx);
  if (!found)
    throw new ClockError(
      "Votre compte n'est relié à aucune fiche salarié de cet établissement, et vous n'y aviez pas de shift ce jour-là : voyez votre responsable.",
    );
  const e = found.e;
  const settings = phoneSettingsOf(await qrSettings(ctx.organizationId, v.establishmentId, dbx));
  if (!settings.phoneEnabled)
    throw new ClockError("Le pointage par téléphone n'est pas activé dans cet établissement : pointez sur la borne.");
  let geo: { distanceM: number; accuracyM: number } | null = null;
  if (settings.zone) {
    const verdict = checkGeofence(settings.zone, v.position);
    if (!verdict.ok) throw new ClockError(verdict.message);
    geo = { distanceM: verdict.distanceM, accuracyM: verdict.accuracyM };
  }
  return recordOfflineEvent(
    { ...ctx, establishmentIds: [v.establishmentId] },
    e,
    v.establishmentId,
    v.kind as ClockKind,
    at,
    now,
    dbx,
    sign,
    {
      via: "telephone",
      ...(geo ? { distanceM: geo.distanceM } : {}),
      ...(abimee ? { signatureAbimee: true } : {}),
      ...(ecart ? { heureTelephone: v.at, ecartMs: ecart } : {}),
    },
  );
}
