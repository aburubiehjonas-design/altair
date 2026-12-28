import { ordreNom } from "@/lib/db/contient";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { eq, and, inArray, isNull, isNotNull, asc, desc, or, lte, gte } from "drizzle-orm";
import { chiffresTelephone, trouveMots } from "@/lib/format/sans-accent";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { isActiveOn, contractChains, mask, wholeContract } from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { belowMinimum } from "@/lib/team/minimum-wage";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import {
  today,
  seesCivilStatus,
  seesHrSensitive,
  hideCivilStatus,
  hideHrSensitive,
  contractForOthers,
  loadEmployee,
  employeeForOthers,
} from "@/lib/services/team/team-commun";

export type EmployeeListFilter = { status?: "actifs" | "sortis" | "tous"; team?: string; kind?: string; q?: string };

/** Liste des salariés des établissements donnés, avec leur contrat en cours (ou le dernier). */
export async function listEmployees(
  ctx: AccessContext,
  establishmentIds: string[],
  f: EmployeeListFilter = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  const status = f.status ?? "actifs";
  const rows = await dbx
    .select({ e: schema.employees, establishmentName: schema.establishments.name })
    .from(schema.employees)
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.employees.establishmentId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        inArray(schema.employees.establishmentId, establishmentIds),
        status === "actifs"
          ? isNull(schema.employees.archivedAt)
          : status === "sortis"
            ? isNotNull(schema.employees.archivedAt)
            : undefined,
        f.team ? eq(schema.employees.team, f.team) : undefined,
      ),
    )
    .orderBy(asc(ordreNom(schema.employees.lastName)), asc(ordreNom(schema.employees.firstName)));
  if (!rows.length) return [];
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      inArray(
        schema.employeeContracts.employeeId,
        rows.map((r) => r.e.id),
      ),
    )
    .orderBy(desc(schema.employeeContracts.startDate));
  const t = today();
  const q = f.q?.trim().toLowerCase();
  // « 06 12 34 56 78 » retrouve le salarié qui appelle ; quatre chiffres au moins, comme pour les clients.
  const phone = chiffresTelephone(q ?? "");
  // Mêmes masques que la fiche (getEmployee) : la liste ne transporte jamais ce que la personne ne peut pas ouvrir.
  const civil = seesCivilStatus(ctx),
    hr = seesHrSensitive(ctx);
  return rows
    .map((r) => {
      const own = contracts.filter((c) => c.employeeId === r.e.id);
      const current = own.find((c) => isActiveOn(c, t)) ?? own.find((c) => c.startDate > t) ?? own[0] ?? null;
      // Date d'embauche : début du contrat initial dont la version affichée est un avenant.
      const hiredOn = current
        ? (contractChains(own).find((ch) => ch.versions.some((v) => v.id === current.id))?.root.startDate ??
          current.startDate)
        : null;
      return {
        employee: {
          ...hideCivilStatus(civil, hideHrSensitive(hr, r.e)),
          // Valeurs chiffrées : jamais utiles à une liste.
          socialSecurityEnc: null,
          ibanEnc: null,
        },
        establishmentName: r.establishmentName,
        contract: contractForOthers(ctx, current),
        hiredOn,
        contractCount: own.length,
      };
    })
    .filter(
      (r) =>
        (!f.kind || r.contract?.kind === f.kind) &&
        (!q ||
          trouveMots(
            // Le poste aussi : « chef de rang » montre qui l'est (C08-207).
            `${r.employee.firstName} ${r.employee.lastName} ${r.employee.birthName} ${r.employee.registryNumber} ${r.employee.email ?? ""} ${r.contract?.position ?? ""}`,
            q,
          ) ||
          (phone.length >= 4 && (r.employee.phone ?? "").replace(/\D/g, "").includes(phone))),
    );
}

/** Fiche complète. NIR et IBAN : en clair avec team.sensitive (et audit de la consultation), sinon masqués. */
export async function getEmployee(
  ctx: AccessContext,
  id: string,
  opts: { reveal?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployee(ctx, id, dbx);
  if (!e) return null;
  const rawContracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, id))
    .orderBy(desc(schema.employeeContracts.startDate));
  // Audit cyber v0.610 (CY-02) : la rémunération des contrats ne sort que pour ceux qui lisent la paie (direction, RH,
  // responsable qui gère la pointeuse, comptable). Chef de cuisine et contrôleur de gestion voient la fiche sans les montants.
  const canSeePay = canReadPayroll(ctx);
  const contracts = rawContracts.map((c) => contractForOthers(ctx, c));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, e.establishmentId));
  const assisted = inAssistance();
  const canSee = seesHrSensitive(ctx, opts.reveal);
  const read = (v: string | null) => {
    if (!v) return null;
    try {
      const plain = open(v);
      return opts.reveal && canSee ? plain : mask(plain);
    } catch {
      return "Illisible (clé de chiffrement)";
    }
  };
  if (opts.reveal && canSee && (e.socialSecurityEnc || e.ibanEnc || assisted))
    await writeAudit(dbx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.reveal_sensitive",
      entityType: "employee",
      entityId: id,
      establishmentId: e.establishmentId,
    });
  const t = today();
  const { socialSecurityEnc: _n, ibanEnc: _i, ...rest } = e;
  return {
    employee: hideCivilStatus(seesCivilStatus(ctx), hideHrSensitive(canSee, rest)),
    establishmentName: est?.name ?? "",
    contracts,
    current: contracts.find((c) => isActiveOn(c, t)) ?? null,
    socialSecurity: read(e.socialSecurityEnc),
    iban: read(e.ibanEnc),
    canSeeSensitive: canSee,
    /** État civil, domicile et banque fournis (sinon null, à afficher « Réservé aux gestionnaires de l'équipe »). */
    canSeeCivil: seesCivilStatus(ctx),
    /** Montants des contrats fournis (sinon remplacés par null, à afficher « Réservé à la paie »). */
    canSeePay,
    /** Assistance ALTAIR : données sensibles masquées, « Afficher » possible (inscrit au journal). */
    assistanceMasked: assisted && !opts.reveal && hasPermission(ctx, "team.sensitive"),
  };
}

/** Équipes proposées : celles des établissements accessibles seulement (audit multi-établissements du 23/12/2026). */
export async function teamNames(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const rows = await dbx
    .selectDistinct({ team: schema.employees.team })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        inArray(schema.employees.establishmentId, await resolveEstablishmentScope(ctx, "all", dbx)),
      ),
    );
  return rows.map((r) => r.team).sort((a, b) => a.localeCompare(b, "fr"));
}

/**
 * Registre unique du personnel (C. trav. L1221-13, D1221-23) : une ligne par contrat, dans l'ordre des embauches,
 * salariés sortis compris. Conservation 5 ans après le départ.
 */
export async function personnelRegister(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  if (!establishmentIds.length) return [];
  // Audit RH v0.631 (P1-4) : le registre est tenu par établissement (L1221-13). Un salarié muté dans le même compte reste
  // au registre de l'établissement quitté, sorti la veille de sa mutation, et entre au registre du nouveau à sa date.
  // Les mutations sont relues dans le journal (`employee.transfer` : établissement avant, après, date).
  const moves = await employeeTransfers(ctx.organizationId, dbx);
  const touched = [...new Set(moves.filter((m) => establishmentIds.includes(m.from)).map((m) => m.employeeId))];
  const rows = await dbx
    .select({ e: schema.employees, c: schema.employeeContracts })
    .from(schema.employeeContracts)
    .innerJoin(schema.employees, eq(schema.employees.id, schema.employeeContracts.employeeId))
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        touched.length
          ? or(inArray(schema.employees.establishmentId, establishmentIds), inArray(schema.employees.id, touched))
          : inArray(schema.employees.establishmentId, establishmentIds),
      ),
    );
  const names = new Map(
    (
      await dbx
        .select({ id: schema.establishments.id, name: schema.establishments.name })
        .from(schema.establishments)
        .where(eq(schema.establishments.organizationId, ctx.organizationId))
    ).map((x) => [x.id, x.name]),
  );
  /** Périodes d'un salarié par établissement : [début, fin] (fin incluse, null = en cours). */
  const segmentsOf = (employeeId: string, current: string) => {
    const own = moves.filter((m) => m.employeeId === employeeId).sort((a, b) => a.date.localeCompare(b.date));
    if (!own.length) return [{ est: current, from: "0000-01-01", to: null as string | null }];
    const out: { est: string; from: string; to: string | null }[] = [];
    let est = own[0]!.from,
      from = "0000-01-01";
    for (const m of own) {
      out.push({ est, from, to: addDaysIso(m.date, -1) });
      est = m.to;
      from = m.date;
    }
    out.push({ est, from, to: null });
    // Changement annulé le jour même : la période vide disparaît et l'établissement d'origine n'a qu'une seule ligne.
    const merged: typeof out = [];
    for (const g of out.filter((g) => g.to === null || g.to >= g.from)) {
      const prev = merged.at(-1);
      if (prev?.est === g.est) prev.to = g.to;
      else merged.push(g);
    }
    return merged;
  };
  const t = today();
  // Une ligne par embauche (contrat initial) et par établissement où elle s'est déroulée ; sortie = fin de la dernière
  // version (avenants compris) ou veille de la mutation.
  return contractChains(rows.map((r) => ({ ...r, id: r.c.id, amendsId: r.c.amendsId, startDate: r.c.startDate })))
    .flatMap(({ root, versions }) => {
      const last = versions[versions.length - 1]!;
      const chainEnd = last.c.endDate;
      return segmentsOf(root.e.id, root.e.establishmentId).flatMap((seg) => {
        if (!establishmentIds.includes(seg.est)) return [];
        const entry = seg.from > root.c.startDate ? seg.from : root.c.startDate;
        const exit = seg.to === null ? chainEnd : chainEnd === null || seg.to < chainEnd ? seg.to : chainEnd;
        if (exit !== null && exit < entry) return [];
        return [
          {
            e: employeeForOthers(ctx, root.e),
            c: contractForOthers(ctx, root.c),
            establishmentId: seg.est,
            establishmentName: names.get(seg.est) ?? "",
            /** Entrée dans CET établissement (embauche, ou date de mutation). */
            entryDate: entry,
            /** Sortie de CET établissement (fin de contrat, ou veille de mutation) ; null = présent. */
            lastEndDate: exit,
            /** Arrivé ou parti par mutation (mention au registre). */
            transfer:
              entry !== root.c.startDate ? ("arrivee" as const) : exit !== chainEnd ? ("depart" as const) : null,
            /** Emploi, qualification et durée du travail à l'entrée, puis à chaque avenant déjà en vigueur ici (C02-134). */
            steps: jobSteps(
              versions.map((v) => v.c),
              entry,
              exit !== null && exit < t ? exit : t,
            ),
          },
        ];
      });
    })
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.e.registryNumber - b.e.registryNumber);
}

/** Versions d'un contrat en vigueur entre l'entrée et `until` (la première est celle du jour d'entrée). */
function jobSteps(versions: (typeof schema.employeeContracts.$inferSelect)[], entry: string, until: string) {
  const sorted = [...versions].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const first = sorted.filter((v) => v.startDate <= entry).at(-1) ?? sorted[0]!;
  return [first, ...sorted.filter((v) => v.startDate > entry && v.startDate <= until)].map((v, i) => ({
    from: i ? v.startDate : entry,
    kind: v.kind,
    position: v.position,
    level: v.level,
    step: v.step,
    category: v.category,
    weeklyHours: v.weeklyHours,
  }));
}

const addDaysIso = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Salariés actifs dont le contrat en cours est payé sous le SMIC ou sous le minimum HCR de leur niveau (aide, voir
 * src/lib/team/minimum-wage.ts).
 * Pour le centre d'alertes : nom, taux constaté et lien vers la fiche.
 */
export async function belowMinimumEmployees(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  // Le message écrit le taux horaire : seulement pour qui lit la paie sur la fiche (droits réglés personne par personne).
  if (!establishmentIds.length || !canReadPayroll(ctx)) return [];
  const e = schema.employees,
    c = schema.employeeContracts;
  const rows = await dbx
    .select({
      id: e.id,
      firstName: e.firstName,
      lastName: e.lastName,
      birthName: e.birthName,
      birthDate: e.birthDate,
      c,
    })
    .from(c)
    .innerJoin(e, eq(e.id, c.employeeId))
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        inArray(e.establishmentId, establishmentIds),
        isNull(e.archivedAt),
        lte(c.startDate, today),
        or(isNull(c.endDate), gte(c.endDate, today)),
      ),
    )
    .orderBy(asc(c.startDate));
  const current = new Map<string, (typeof rows)[number]>();
  for (const r of rows) current.set(r.id, r); // le dernier commencé l'emporte
  // Alternants (C02-237, C02-238) : le pourcentage suit l'année du contrat, comptée depuis sa première version et non depuis l'avenant.
  const training = (kind: string) => kind === "apprentissage" || kind === "professionnalisation";
  const learners = [...current.values()].filter((r) => training(r.c.kind)).map((r) => r.id);
  const versions = learners.length
    ? await dbx
        .select()
        .from(c)
        .where(and(eq(c.organizationId, ctx.organizationId), inArray(c.employeeId, learners)))
    : [];
  return [...current.values()].flatMap((r) => {
    const since = training(r.c.kind) ? wholeContract(versions, r.c).startDate : null;
    const below = belowMinimum(r.c, r.birthDate, today, since);
    return below ? [{ id: r.id, name: `${r.firstName} ${r.lastName || r.birthName}`.trim(), ...below }] : [];
  });
}

/**
 * Comptes liés aux fiches de la liste Équipe (05/12/2026) : rôle dans l'organisation et invitation acceptée
 * (la personne s'est déjà connectée) ou seulement envoyée. Lecture seule, filtrée sur l'organisation.
 */
export async function teamAccounts(ctx: AccessContext, userIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const out = new Map<string, { role: (typeof schema.memberships.$inferSelect)["role"]; accepted: boolean }>();
  if (!userIds.length) return out;
  const rows = await dbx
    .select({ userId: schema.memberships.userId, role: schema.memberships.role, lastLoginAt: schema.users.lastLoginAt })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(and(eq(schema.memberships.organizationId, ctx.organizationId), inArray(schema.memberships.userId, userIds)));
  for (const r of rows) out.set(r.userId, { role: r.role, accepted: !!r.lastLoginAt });
  return out;
}
