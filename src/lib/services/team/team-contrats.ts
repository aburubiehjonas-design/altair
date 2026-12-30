import { logged } from "@/lib/fallback";
import { eq, and, notInArray, inArray, sql, lte, or, isNull, gte, exists } from "drizzle-orm";
import { withAgreedEnds } from "@/lib/services/team/contract-terms";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import {
  contractKindLabel,
  HCR_POSITIONS,
  hcrPosition,
  HCR_POLES,
  isReturn,
  returnedTerms,
  temporary,
} from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { dpaeVue } from "@/lib/team/dpae";
import { type ExitOutcome, offboardEmployee } from "@/lib/services/team/employee-exit";
import { assertEmployeePeriodOpen } from "@/lib/services/finance/period-guard";
import { computePayrollEstimate, addDays, D } from "@/lib/finance";
import { payrollCostInputs } from "@/lib/services/team/payroll-cost";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  assertSameVersions,
  amendmentsTiedTo,
  returnKept,
  returnRow,
  returnToFollow,
  signedAmong,
  versionEndedOn,
} from "@/lib/services/team/avenant-temporaire";
import {
  type ContractInput,
  type RetroImpact,
  loadEmployee,
  TeamError,
  contractSchema,
  today,
  isUuid,
  isoDate,
} from "@/lib/services/team/team-commun";
import { absencesAfter, shiftsAfter } from "@/lib/services/team/team-depart";

/** Masse salariale estimée d'un établissement sur une plage (brut, chargé), lue dans la transaction en cours. */
async function payrollTotals(
  ctx: AccessContext,
  establishmentId: string,
  period: { from: string; to: string },
  dbx: DB,
) {
  const pi = await payrollCostInputs(ctx, [establishmentId], period, dbx);
  const e = computePayrollEstimate({
    period,
    establishmentIds: [establishmentId],
    days: pi.days,
    contextDays: pi.contextDays,
    leaveDays: pi.leaveDays,
    siblingDays: pi.siblingDays,
    companyOf: pi.companyOf,
    bonuses: pi.bonuses,
    versions: pi.versions,
    notes: pi.notes,
    payrollCharges: [],
    withDetail: false,
    isDemo: false,
  });
  return { gross: e.grossHt.value, loaded: e.loadedHt.value };
}

/**
 * Ajoute un contrat, ou un avenant si `amendsId` est fourni (l'avenant met fin à la version précédente la veille de son effet).
 * Avenant daté dans le passé (FIN-013) : motif obligatoire, et l'effet sur la masse salariale déjà écoulée est chiffré,
 * journalisé et renvoyé (« recalcule N semaines : +Y € »). Un mois clôturé reste refusé (FIN-004).
 */
export async function addContract(
  ctx: AccessContext,
  employeeId: string,
  input: ContractInput & {
    amendsId?: string | null;
    retroReason?: string | null;
    temporaryUntil?: string | null;
    /** Le salarié reste finalement : l'avenant annule le départ déjà saisi. */
    cancelExit?: boolean;
  },
  dbx: DB = defaultDb,
): Promise<typeof schema.employeeContracts.$inferSelect & { retroImpact: RetroImpact | null; rehired: boolean }> {
  assertPermission(ctx, "team.manage");
  const emp = await loadEmployee(ctx, employeeId, dbx);
  if (!emp) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  // Réembauche (v0.283) : un nouveau contrat (pas un avenant) réintègre un salarié sorti des effectifs.
  if (emp.archivedAt && input.amendsId)
    throw new TeamError("Ce salarié est sorti des effectifs : saisissez un nouveau contrat.");
  const data = contractSchema.parse(input);
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, employeeId));
  let amended: (typeof contracts)[number] | undefined;
  if (input.amendsId) {
    amended = contracts.find((c) => c.id === input.amendsId);
    if (!amended) throw new TeamError("Contrat d'origine introuvable.", { code: "introuvable" });
    if (data.startDate <= amended.startDate)
      throw new TeamError("L'avenant doit prendre effet après le début du contrat qu'il modifie.");
    if (amended.endDate && amended.endDate < data.startDate)
      throw new TeamError("Le contrat d'origine est déjà terminé à cette date.");
  }
  // Départ déjà saisi (préavis en cours) : l'avenant le garde. Il l'effaçait, le salarié ne sortait plus des effectifs (C02-336).
  const kept = returnKept(amended, contracts, data, input.temporaryUntil);
  const leaving = kept
    ? { endDate: amended!.endDate, endReason: "avenant" }
    : !input.cancelExit &&
        amended?.endDate &&
        amended.endReason &&
        amended.endReason !== "avenant" &&
        amended.kind === data.kind &&
        (!data.endDate || data.endDate === amended.endDate)
      ? { endDate: amended.endDate, endReason: amended.endReason }
      : { endDate: data.endDate };
  const back =
    amended && input.temporaryUntil && !kept
      ? returnRow(amended, data, input.temporaryUntil, leaving.endDate, !!input.cancelExit)
      : null;
  // Dernier jour où l'avenant change quelque chose : ensuite, les conditions d'avant reviennent.
  const lastDay = (kept ? amended!.endDate : back ? input.temporaryUntil : data.endDate) ?? "9999-12-31";
  // Pas deux contrats qui se chevauchent (hors version amendée, close la veille).
  const overlap = contracts
    .filter((c) => c.id !== amended?.id && c.id !== kept?.id)
    .find((c) => c.startDate <= (leaving.endDate ?? "9999-12-31") && (c.endDate ?? "9999-12-31") >= data.startDate);
  if (overlap && amended && overlap.amendsId === amended.id)
    throw new TeamError(
      `Un avenant suit déjà cette version, le ${overlap.startDate.split("-").reverse().join("/")} : supprimez-le d'abord s'il ne doit plus s'appliquer.`,
    );
  if (overlap)
    throw new TeamError(
      `Un contrat couvre déjà cette période (depuis le ${overlap.startDate.split("-").reverse().join("/")}).`,
    );
  // Mois clos (FIN-004) : un contrat ou un avenant qui prend effet dans un mois clôturé en changerait la masse salariale.
  // La paie suit l'établissement des shifts et pointages : chaque établissement où le salarié a travaillé sur la plage est contrôlé.
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    employeeId,
    { from: data.startDate, to: lastDay },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  const now = today();
  const retro =
    amended && data.startDate < now ? { from: data.startDate, to: [addDays(now, -1), lastDay].sort()[0]! } : null;
  const retroReason = retro ? (input.retroReason ?? "").trim() : null;
  if (retro && (!retroReason || retroReason.length < 5))
    throw new TeamError(
      "Cet avenant prend effet dans le passé : indiquez le motif (5 caractères au moins). Il reste au journal, avec l'effet chiffré sur la masse salariale.",
    );
  if (retroReason && retroReason.length > 500) throw new TeamError("Motif : 500 caractères au plus.");
  return dbx
    .transaction(async (tx) => {
      await unSeulGeste(tx, `contrat:${employeeId}`);
      const [enregistre] = await tx
        .select({ startDate: schema.employeeContracts.startDate })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, employeeId),
            contracts.length
              ? notInArray(
                  schema.employeeContracts.id,
                  contracts.map((c) => c.id),
                )
              : undefined,
          ),
        )
        .limit(1);
      if (enregistre)
        throw new TeamError("Un contrat vient d'être enregistré pour ce salarié : rouvrez sa fiche pour le voir.");
      await tenirSalarie(tx, ctx.organizationId, employeeId);
      await assertSameVersions(tx, employeeId, contracts);
      const [fiche] = await tx
        .select({ archivedAt: schema.employees.archivedAt })
        .from(schema.employees)
        .where(eq(schema.employees.id, employeeId));
      if (!emp.archivedAt && fiche?.archivedAt)
        throw new TeamError(
          "Ce salarié vient d'être sorti des effectifs : rouvrez sa fiche avant d'ajouter un contrat.",
        );
      const before = retro ? await payrollTotals(ctx, emp.establishmentId, retro, tx) : null;
      if (amended) {
        const dayBefore = new Date(Date.parse(`${data.startDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
        await tx
          .update(schema.employeeContracts)
          .set({ endDate: dayBefore, endReason: "avenant", updatedAt: new Date() })
          .where(eq(schema.employeeContracts.id, amended.id));
      }
      const [row] = await tx
        .insert(schema.employeeContracts)
        .values({
          ...data,
          ...(input.temporaryUntil && back ? { endDate: input.temporaryUntil, endReason: "avenant" } : leaving),
          amendsId: amended?.id ?? null,
          organizationId: ctx.organizationId,
          employeeId,
          createdBy: ctx.userId,
        })
        .returning();
      if (kept)
        await tx
          .update(schema.employeeContracts)
          .set({ amendsId: row!.id, updatedAt: new Date() })
          .where(eq(schema.employeeContracts.id, kept.id));
      if (back) {
        const [retour] = await tx
          .insert(schema.employeeContracts)
          .values({
            ...back,
            ...leaving,
            amendsId: row!.id,
            organizationId: ctx.organizationId,
            employeeId,
            createdBy: ctx.userId,
          })
          .returning();
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "contract.amend",
          entityType: "employee_contract",
          entityId: retour!.id,
          establishmentId: emp.establishmentId,
          before: row,
          after: retour,
        });
      }
      const rehired = !!emp.archivedAt && (!data.endDate || data.endDate >= now);
      if (rehired) {
        await tx
          .update(schema.employees)
          .set({ archivedAt: null, updatedAt: new Date() })
          .where(eq(schema.employees.id, employeeId));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "employee.rehire",
          entityType: "employee",
          entityId: employeeId,
          establishmentId: emp.establishmentId,
          after: { contractId: row!.id, startDate: data.startDate },
        });
      }
      let retroImpact: RetroImpact | null = null;
      if (retro && before) {
        const after = await payrollTotals(ctx, emp.establishmentId, retro, tx);
        const delta = (a: string | null, b: string | null) =>
          a !== null && b !== null ? new D(b).minus(new D(a)).toFixed(2) : null;
        const days =
          Math.round((Date.parse(`${retro.to}T00:00:00Z`) - Date.parse(`${retro.from}T00:00:00Z`)) / 86_400_000) + 1;
        retroImpact = {
          ...retro,
          weeks: Math.ceil(days / 7),
          grossDelta: delta(before.gross, after.gross),
          loadedDelta: delta(before.loaded, after.loaded),
        };
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: amended ? "contract.amend" : "contract.create",
        entityType: "employee_contract",
        entityId: row!.id,
        establishmentId: emp.establishmentId,
        before: amended ?? null,
        after: retroImpact ? { ...row, reason: retroReason, retroImpact } : row,
      });
      return { ...row!, retroImpact, rehired };
    })
    .then(async (r) => {
      await suivreEquipe({ organizationId: ctx.organizationId, employeeId, userId: ctx.userId }, dbx);
      return r;
    });
}

/* ── Corriger ou supprimer un contrat saisi par erreur (v0.289, demande du porteur du 08/12 : « je me suis trompé sur la date […] impossible de changer ? ») ── */

/** Un contrat ou un avenant signé (signature électronique) ne se corrige plus : on le termine ou on fait un avenant. */
async function assertNotSigned(dbx: DB, organizationId: string, contractId: string) {
  const SR = schema.signatureRequests;
  const [signed] = await dbx
    .select({ id: SR.id })
    .from(SR)
    .where(
      and(
        eq(SR.organizationId, organizationId),
        eq(SR.contractId, contractId),
        inArray(SR.kind, ["contrat", "avenant"]),
        eq(SR.status, "signe"),
      ),
    )
    .limit(1);
  if (signed)
    throw new TeamError(
      "Ce contrat a été signé par le salarié : il ne se corrige plus. Terminez-le ou créez un avenant.",
    );
}

/** Salarié tenu avant ses demandes de signature et ses contrats : même ordre partout, transfert compris (C12-074, C12-365). */
export async function tenirSalarie(tx: Pick<DB, "select">, organizationId: string, employeeId: string) {
  const E = schema.employees;
  await tx
    .select({ id: E.id })
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, organizationId)))
    .for("no key update");
}

/**
 * Annule les demandes de signature encore en attente : le document envoyé ne correspond plus au contrat. Inscrit au journal de
 * preuve de la demande ; renvoie le nombre de demandes annulées, pour dire à la direction qu'il faut renvoyer le document.
 */
export async function cancelPendingSignatures(
  tx: Pick<DB, "update">,
  organizationId: string,
  contractId: string,
): Promise<number> {
  const SR = schema.signatureRequests;
  const event = { at: new Date().toISOString(), event: "annulation", ip: null, ua: null };
  const rows = await tx
    .update(SR)
    .set({ status: "annule", codeHash: null, events: sql`${SR.events} || ${JSON.stringify([event])}::jsonb` })
    .where(and(eq(SR.organizationId, organizationId), eq(SR.contractId, contractId), eq(SR.status, "en_attente")))
    .returning({ id: SR.id });
  return rows.length;
}

const dayBeforeIso = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Corrige un contrat ou un avenant saisi par erreur (dates comprises), tant qu'il n'est pas signé. La correction remplace
 * la saisie (pas d'avenant) ; l'avant, l'après et le motif sont au journal. Un mois clôturé reste refusé.
 */
export async function correctContract(
  ctx: AccessContext,
  contractId: string,
  input: ContractInput & { reason?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const C = schema.employeeContracts;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const reason = (input.reason ?? "").trim();
  if (reason.length < 3) throw new TeamError("Indiquez le motif de la correction (ex. « mauvaise date de début »).");
  if (reason.length > 500) throw new TeamError("Motif : 500 caractères au plus.");
  const data = contractSchema.parse(input);
  await assertNotSigned(dbx, ctx.organizationId, c.id);
  const contracts = await dbx.select().from(C).where(eq(C.employeeId, c.employeeId));
  const prev = c.amendsId ? contracts.find((x) => x.id === c.amendsId) : undefined;
  const next = contracts.find((x) => x.amendsId === c.id);
  // Une version suivante (avenant) garde sa date : la fin de cette version reste la veille de l'avenant.
  const endDate = next ? c.endDate : data.endDate;
  if (prev && data.startDate <= prev.startDate)
    throw new TeamError(
      `L'avenant doit prendre effet après le ${prev.startDate.split("-").reverse().join("/")} (début de la version précédente).`,
    );
  if (next && data.startDate >= next.startDate)
    throw new TeamError(
      `Le contrat doit commencer avant son avenant du ${next.startDate.split("-").reverse().join("/")}.`,
    );
  if (endDate && endDate < data.startDate) throw new TeamError("La date de fin est avant la date de début.");
  // Retour d'un avenant temporaire : sa date et le terme du contrat sont écrits ailleurs, dans un document signé ou à signer.
  const closes = prev && temporary(prev, contracts)?.back.id === c.id;
  if (closes && c.kind !== "cdi" && data.endDate !== c.endDate)
    throw new TeamError("La fin du contrat se change par un avenant sur cette version, pas en corrigeant le retour.");
  const tied =
    closes && data.startDate !== c.startDate ? await amendmentsTiedTo(c, contracts, ctx.organizationId, dbx) : [];
  const follows = returnToFollow(c, contracts);
  const chainIds = new Set([c.id, prev?.id, next?.id].filter(Boolean) as string[]);
  const overlap = contracts
    .filter((x) => !chainIds.has(x.id))
    .find((x) => x.startDate <= (endDate ?? "9999-12-31") && (x.endDate ?? "9999-12-31") >= data.startDate);
  if (overlap)
    throw new TeamError(
      `Un autre contrat couvre déjà cette période (depuis le ${overlap.startDate.split("-").reverse().join("/")}).`,
    );
  const from = [c.startDate, data.startDate].sort()[0]!;
  const to = [c.endDate, endDate, ...(follows ? [follows.endDate] : [])]
    .map((d) => d ?? "9999-12-31")
    .sort()
    .at(-1)!;
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    emp.id,
    { from, to },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  return dbx
    .transaction(async (tx) => {
      await tenirSalarie(tx, ctx.organizationId, emp.id);
      await assertSameVersions(tx, emp.id, contracts, c.id);
      // Demandes en attente closes d'abord : une signature donnée au même instant est vue, et le contrat signé reste (C13-132).
      const signaturesCancelled = await cancelPendingSignatures(tx, ctx.organizationId, c.id);
      await assertNotSigned(tx, ctx.organizationId, c.id);
      // Contrat relu et tenu ici : la DPAE a pu être enregistrée depuis l'ouverture (C12-045).
      const [live] = await tx
        .select({ dpaeStatus: C.dpaeStatus, dpaeNote: C.dpaeNote })
        .from(C)
        .where(eq(C.id, c.id))
        .for("no key update");
      if (!live) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
      // DPAE déjà enregistrée pour une autre date d'embauche : la remarque du bloc DPAE le dit, jusqu'à la prochaine saisie (C02-080).
      const frDay = (d: string) => d.split("-").reverse().join("/");
      const dpaeNote =
        live.dpaeStatus === "enregistree" && data.startDate !== c.startDate
          ? `Date d'embauche corrigée après la DPAE (du ${frDay(c.startDate)} au ${frDay(data.startDate)}) : vérifiez la déclaration auprès de l'URSSAF.${live.dpaeNote ? ` ${live.dpaeNote}` : ""}`.slice(
              0,
              300,
            )
          : live.dpaeNote;
      const [row] = await tx
        .update(C)
        .set({
          ...data,
          endDate,
          endReason: next ? c.endReason : endDate ? c.endReason : null,
          dpaeNote,
          updatedAt: new Date(),
        })
        .where(eq(C.id, c.id))
        .returning();
      for (const id of tied) await cancelPendingSignatures(tx, ctx.organizationId, id);
      if (tied.length) await amendmentsTiedTo(c, contracts, ctx.organizationId, tx);
      if (follows)
        await tx
          .update(C)
          .set({ ...returnedTerms(row!), updatedAt: new Date() })
          .where(eq(C.id, follows.id));
      if (prev && data.startDate !== c.startDate)
        await tx
          .update(C)
          .set({ endDate: dayBeforeIso(data.startDate), updatedAt: new Date() })
          .where(eq(C.id, prev.id));
      // Sorti des effectifs par une fin saisie par erreur : le contrat corrigé court encore, le salarié revient (C02-081). Son
      // accès ALTAIR et son code de pointeuse, retirés à la sortie, se redonnent depuis sa fiche.
      if (emp.archivedAt && (c.endDate ?? "9999-12-31") < today() && (endDate ?? "9999-12-31") >= today()) {
        await tx
          .update(schema.employees)
          .set({ archivedAt: null, updatedAt: new Date() })
          .where(eq(schema.employees.id, emp.id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "employee.restore",
          entityType: "employee",
          entityId: emp.id,
          establishmentId: emp.establishmentId,
          after: { contractId: c.id, endDate },
        });
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.correct",
        entityType: "employee_contract",
        entityId: c.id,
        establishmentId: emp.establishmentId,
        before: c,
        after: row,
        reason,
      });
      return { ...row!, signaturesCancelled };
    })
    .then(async (r) => {
      await suivreEquipe({ organizationId: ctx.organizationId, employeeId: emp.id, userId: ctx.userId }, dbx);
      return r;
    });
}

type ContractRow = typeof schema.employeeContracts.$inferSelect;

/**
 * Fin rendue à la version précédente quand son avenant est supprimé (C02-199) : celle convenue avant lui. Un avenant qui
 * prolongeait un CDD lui laissait sinon son propre terme. Un départ déjà saisi sur l'avenant reste vrai ; un autre contrat
 * enregistré depuis n'est jamais recouvert.
 */
async function endGivenBack(
  organizationId: string,
  contracts: ContractRow[],
  prev: ContractRow,
  amendment: ContractRow,
  dbx: DB,
): Promise<{ endDate: string | null; endReason: string | null }> {
  const kept = { endDate: amendment.endDate, endReason: amendment.endDate ? amendment.endReason : null };
  if (kept.endReason) return kept;
  const agreed = (await withAgreedEnds(organizationId, [prev, amendment], dbx))[0]!;
  if (agreed.endReason === "avenant") return kept;
  const covered = contracts.some(
    (x) =>
      x.id !== prev.id &&
      x.id !== amendment.id &&
      x.startDate > prev.startDate &&
      x.startDate <= (agreed.endDate ?? "9999-12-31"),
  );
  return covered ? kept : { endDate: agreed.endDate, endReason: agreed.endReason };
}

/**
 * Supprime un contrat ou un avenant saisi par erreur : seulement la dernière version, jamais signée, sans DPAE enregistrée.
 * Un avenant supprimé rend à la version précédente sa date de fin d'origine.
 */
export async function deleteContract(ctx: AccessContext, contractId: string, reasonIn: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const C = schema.employeeContracts;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, contractId), eq(C.organizationId, ctx.organizationId)));
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const reason = reasonIn.trim();
  if (reason.length < 3) throw new TeamError("Indiquez pourquoi ce contrat est supprimé (ex. « saisi en double »).");
  await assertNotSigned(dbx, ctx.organizationId, c.id);
  const contracts = await dbx.select().from(C).where(eq(C.employeeId, c.employeeId));
  const temp = temporary(c, contracts);
  // Changement fait pendant un avenant temporaire : supprimé seul, le retour reste à sa date.
  const relinked = temp && c.startDate !== temp.since && temp.back.amendsId === c.id ? temp.back : null;
  if (!relinked && contracts.some((x) => x.amendsId === c.id))
    throw new TeamError("Supprimez d'abord l'avenant qui suit ce contrat.");
  if (!c.amendsId && c.dpaeStatus)
    throw new TeamError(
      "Une DPAE est enregistrée sur ce contrat : effacez-la d'abord (bloc DPAE), puis supprimez le contrat.",
    );
  const prev = c.amendsId ? contracts.find((x) => x.id === c.amendsId) : undefined;
  const tied =
    prev && temporary(prev, contracts)?.back.id === c.id
      ? await amendmentsTiedTo(c, contracts, ctx.organizationId, dbx)
      : [];
  const back = prev ? await endGivenBack(ctx.organizationId, contracts, prev, c, dbx) : null;
  await assertEmployeePeriodOpen(
    dbx,
    ctx.organizationId,
    emp.id,
    { from: c.startDate, to: [c.endDate, back ? back.endDate : c.endDate].map((d) => d ?? "9999-12-31").sort()[1]! },
    [emp.establishmentId],
    (m) => new TeamError(m),
  );
  await dbx.transaction(async (tx) => {
    // Signé, déclaré ou suivi d'un avenant au même instant (C13-132) : revérifié contrat verrouillé, demandes en attente closes.
    await unSeulGeste(tx, `contrat:${c.employeeId}`);
    await tenirSalarie(tx, ctx.organizationId, c.employeeId);
    await assertSameVersions(tx, c.employeeId, contracts, c.id);
    await cancelPendingSignatures(tx, ctx.organizationId, c.id);
    await assertNotSigned(tx, ctx.organizationId, c.id);
    const [vu] = await tx.select({ dpae: C.dpaeStatus }).from(C).where(eq(C.id, c.id)).for("update");
    const [suite] = await tx.select({ id: C.id }).from(C).where(eq(C.amendsId, c.id)).limit(1);
    if (!vu || suite?.id !== relinked?.id || vu.dpae !== c.dpaeStatus)
      throw new TeamError("Ce contrat vient de changer : rien n'est supprimé. Rechargez la page pour le voir.");
    for (const id of tied) await cancelPendingSignatures(tx, ctx.organizationId, id);
    if (tied.length) await amendmentsTiedTo(c, contracts, ctx.organizationId, tx);
    if (relinked) await tx.update(C).set({ amendsId: c.amendsId, updatedAt: new Date() }).where(eq(C.id, relinked.id));
    if (prev)
      await tx
        .update(C)
        .set({ ...back!, updatedAt: new Date() })
        .where(eq(C.id, prev.id));
    await tx.delete(C).where(eq(C.id, c.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "contract.delete",
      entityType: "employee_contract",
      entityId: c.id,
      establishmentId: emp.establishmentId,
      before: c,
      reason,
    });
  });
  await suivreEquipe({ organizationId: ctx.organizationId, employeeId: emp.id, userId: ctx.userId }, dbx);
}

/**
 * Équipe d'un salarié remise au poste de son contrat, une fois le contrat enregistré. En panne, le contrat reste annoncé comme
 * enregistré (C12-355) : dit refusé, il était ressaisi, et la fiche créée deux fois. Le passage quotidien reprend l'équipe.
 */
export async function suivreEquipe(
  scope: { organizationId: string; employeeId: string; userId: string },
  dbx: DB,
): Promise<void> {
  await syncTeamsFromContracts(today(), scope, dbx).catch(logged("equipe-contrat", 0));
}

/**
 * L'équipe suit le poste du contrat en cours (v0.291, demande du porteur du 08/12 : « premier contrat en Cuisine, nouveau
 * contrat Serveur : ça doit changer automatiquement en Salle »). Postes de la liste HCR seulement (pôle Salle, Bar, Accueil,
 * Cuisine) ; un poste hors liste laisse l'équipe choisie à la main. Appelé à chaque écriture de contrat et chaque jour (contrat
 * ou avenant qui prend effet plus tard).
 */
export async function syncTeamsFromContracts(
  today: string,
  scope: {
    organizationId?: string;
    employeeId?: string;
    userId?: string | null;
    /** Passage quotidien : une équipe hors pôles HCR (Plonge, Direction…) n'est changée que par un contrat qui commence ce jour. */ daily?: boolean;
  } = {},
  dbx: DB = defaultDb,
): Promise<number> {
  const C = schema.employeeContracts,
    E = schema.employees;
  const rows = await dbx
    .select({
      id: E.id,
      organizationId: E.organizationId,
      establishmentId: E.establishmentId,
      team: E.team,
      position: C.position,
      startDate: C.startDate,
      contractId: C.id,
    })
    .from(C)
    .innerJoin(E, eq(E.id, C.employeeId))
    .where(
      and(
        lte(C.startDate, today),
        or(isNull(C.endDate), gte(C.endDate, today)),
        inArray(
          C.position,
          HCR_POSITIONS.map((p) => p.label),
        ),
        ...(scope.organizationId ? [eq(E.organizationId, scope.organizationId)] : []),
        ...(scope.employeeId ? [eq(E.id, scope.employeeId)] : []),
      ),
    );
  // Plusieurs contrats actifs le même jour (cas anormal) : le plus récent l'emporte.
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const b = latest.get(r.id);
    if (!b || r.startDate > b.startDate) latest.set(r.id, r);
  }
  const suite = chacun("équipe selon le contrat");
  let changed = 0;
  for (const r of latest.values()) {
    const pole = hcrPosition(r.position)?.pole;
    if (!pole || pole === r.team) continue;
    if (scope.daily && !(HCR_POLES as readonly string[]).includes(r.team) && r.startDate !== today) continue;
    const change = async () => {
      await dbx.transaction(async (tx) => {
        // Fiche tenue puis relue (C12-377) : l'équipe ou le contrat changé par une personne à cet instant l'emporte.
        await tenirSalarie(tx, r.organizationId, r.id);
        const [range] = await tx
          .update(E)
          .set({ team: pole, updatedAt: new Date() })
          .where(
            and(
              eq(E.id, r.id),
              eq(E.team, r.team),
              exists(
                tx
                  .select({ un: sql`1` })
                  .from(C)
                  .where(
                    and(
                      eq(C.id, r.contractId),
                      eq(C.position, r.position!),
                      lte(C.startDate, today),
                      or(isNull(C.endDate), gte(C.endDate, today)),
                    ),
                  ),
              ),
            ),
          )
          .returning({ id: E.id });
        if (!range) return;
        await writeAudit(tx, {
          organizationId: r.organizationId,
          userId: scope.userId ?? null,
          action: "employee.team_from_contract",
          entityType: "employee",
          entityId: r.id,
          establishmentId: r.establishmentId,
          before: { team: r.team },
          after: { team: pole, position: r.position },
        });
        changed++;
      });
    };
    // Demande d'une personne : son erreur lui est rendue. Passage quotidien : les autres salariés sont traités.
    if (scope.daily) await suite.essayer(`salarié ${r.id}`, change, r.organizationId);
    else await change();
  }
  suite.conclure();
  return changed;
}
export type DpaeInput = {
  status: string | null;
  declaredOn?: string | null;
  reference?: string | null;
  note?: string | null;
  /** Ce que le formulaire affichait (`dpaeVue`). Absent (accusé de l'URSSAF, fichier joint) : pas de contrôle. */
  vue?: string | null;
};

/**
 * DPAE enregistrée dans ALTAIR (ADR-094) : sur le contrat initial seulement. ALTAIR ne déclare rien et n'indique aucun délai :
 * il garde la date et le n° d'accusé saisis par le restaurateur, ou sa déclaration « non concerné » avec un motif.
 * Statut vide : la saisie est effacée (correction tracée au journal d'audit, avant / après).
 */
export async function recordDpae(ctx: AccessContext, contractId: string, input: DpaeInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const [c] = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
    );
  const emp = c ? await loadEmployee(ctx, c.employeeId, dbx) : null;
  if (!c || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  if (c.amendsId) throw new TeamError("La DPAE se rattache au contrat initial, pas à un avenant.");
  const status = input.status?.trim() || null;
  const clean = (v: string | null | undefined, max: number) => (v?.trim() ? v.trim().slice(0, max) : null);
  let values: {
    dpaeStatus: string | null;
    dpaeDeclaredOn: string | null;
    dpaeReference: string | null;
    dpaeNote: string | null;
  };
  if (status === null) values = { dpaeStatus: null, dpaeDeclaredOn: null, dpaeReference: null, dpaeNote: null };
  else if (status === "enregistree") {
    const declaredOn = input.declaredOn?.trim() || "";
    if (!isCalendarDay(declaredOn)) throw new TeamError("Indiquez la date de la DPAE.");
    if (declaredOn > today()) throw new TeamError("La date de la DPAE ne peut pas être dans le futur.");
    values = {
      dpaeStatus: status,
      dpaeDeclaredOn: declaredOn,
      dpaeReference: clean(input.reference, 40),
      dpaeNote: clean(input.note, 300),
    };
  } else if (status === "non_concernee_declaree") {
    const note = clean(input.note, 300);
    if (!note) throw new TeamError("Indiquez le motif : « non concerné » est une déclaration de l'établissement.");
    values = { dpaeStatus: status, dpaeDeclaredOn: null, dpaeReference: null, dpaeNote: note };
  } else throw new TeamError("Statut de DPAE invalide.");
  return dbx.transaction(async (tx) => {
    const [now] = await tx
      .select()
      .from(schema.employeeContracts)
      .where(eq(schema.employeeContracts.id, contractId))
      .for("no key update");
    if (!now) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
    // L'accusé de l'URSSAF arrive tout seul : une page ouverte avant lui l'effaçait en enregistrant ses cases vides (C02-144).
    if (input.vue && input.vue !== dpaeVue(now))
      throw new TeamError(
        "La DPAE de ce contrat a changé depuis l'ouverture de cette page (accusé reçu ou saisie d'un collègue). Rien n'est enregistré : rechargez la page pour la voir.",
      );
    const [row] = await tx
      .update(schema.employeeContracts)
      .set({ ...values, updatedAt: new Date() })
      .where(
        and(
          eq(schema.employeeContracts.id, contractId),
          eq(schema.employeeContracts.organizationId, ctx.organizationId),
        ),
      )
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "contract.dpae",
      entityType: "employee_contract",
      entityId: contractId,
      before: {
        dpaeStatus: now.dpaeStatus,
        dpaeDeclaredOn: now.dpaeDeclaredOn,
        dpaeReference: now.dpaeReference,
        dpaeNote: now.dpaeNote,
      },
      after: values,
    });
    return row!;
  });
}

export const END_REASONS = [
  { code: "fin_cdd", label: "Fin de CDD" },
  { code: "demission", label: "Démission" },
  { code: "rupture_conventionnelle", label: "Rupture conventionnelle" },
  { code: "licenciement", label: "Licenciement" },
  { code: "faute_grave", label: "Licenciement pour faute grave" },
  // Seul motif qui retire le maintien de la mutuelle et de la prévoyance (L911-8 du Code de la sécurité sociale, C02-220).
  { code: "faute_lourde", label: "Licenciement pour faute lourde" },
  { code: "fin_periode_essai", label: "Rupture de la période d'essai" },
  { code: "retraite", label: "Départ à la retraite" },
  { code: "mutation_groupe", label: "Mutation dans le groupe" },
  { code: "rupture_anticipee", label: "Rupture anticipée d'un commun accord" },
  { code: "autre", label: "Autre" },
] as const;

const CDD_KINDS: readonly string[] = ["cdd", "extra", "saisonnier"];
/**
 * Motifs possibles pour ce type de contrat (C02-222). Un CDD ne finit avant son terme que par un commun accord, une faute grave
 * ou une embauche en CDI (L1243-1 et L1243-2) : ni licenciement simple, ni rupture conventionnelle. Un CDI n'a pas de terme.
 */
export function endReasonsFor(kind: string) {
  const cdd = CDD_KINDS.includes(kind);
  const faute = (label: string) => label.replace("Licenciement pour faute", "Rupture pour faute");
  return END_REASONS.filter((r) =>
    cdd
      ? r.code !== "licenciement" && r.code !== "rupture_conventionnelle"
      : (r.code !== "fin_cdd" && r.code !== "rupture_anticipee") || (kind !== "cdi" && kind !== "dirigeant"),
  ).map((r) => ({ code: r.code, label: cdd ? faute(r.label) : r.label }));
}

/** Fin de contrat : fixe la date de fin et le motif. Le salarié sort des effectifs si plus aucun contrat ne court après cette date. */
export async function endContract(
  ctx: AccessContext,
  contractId: string,
  /** `moved` : les avenants d'après ont été recopiés chez le nouvel employeur, ils ne sont plus à supprimer à la main. */
  input: { endDate: string; endReason: string; moved?: boolean },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  if (!isUuid(contractId)) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const [asked] = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(
      and(eq(schema.employeeContracts.id, contractId), eq(schema.employeeContracts.organizationId, ctx.organizationId)),
    );
  const emp = asked ? await loadEmployee(ctx, asked.employeeId, dbx) : null;
  if (!asked || !emp) throw new TeamError("Contrat introuvable.", { code: "introuvable" });
  const endDate = isoDate.parse(input.endDate);
  const all = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, asked.employeeId));
  // Dernier jour après un avenant à venir : c'est lui qui se termine. L'écran ne propose que la version du jour (C02-345).
  const { target: c, later } = versionEndedOn(asked, all, endDate);
  if (!END_REASONS.some((r) => r.code === input.endReason)) throw new TeamError("Motif de fin obligatoire.");
  if (!endReasonsFor(c.kind).some((r) => r.code === input.endReason))
    throw new TeamError(
      `Le motif « ${END_REASONS.find((r) => r.code === input.endReason)!.label} » n'existe pas pour ce type de contrat (${contractKindLabel(c.kind)}). Choisissez-en un autre dans la liste.`,
    );
  if (endDate < c.startDate) throw new TeamError("La fin précède le début du contrat.");
  // Un avenant à venir continuait seul après la fin de son contrat, ou se superposait à lui : salarié jamais sorti des
  // effectifs, ou deux contrats le même jour (C02-037).
  const others = all.filter((x) => x.id !== c.id);
  // Un retour d'avenant temporaire se retire seul. Un avenant signé ne se supprime pas à la main : le départ le retire aussi,
  // sinon il ne pouvait pas être enregistré. Le document signé et la trace au journal restent.
  if (!input.moved) {
    const signed = await signedAmong(
      later.map((x) => x.id),
      ctx.organizationId,
      dbx,
    );
    const amendment = later.find((x) => !isReturn(x, all) && !signed.has(x.id));
    if (amendment)
      throw new TeamError(
        `Un avenant prend effet le ${amendment.startDate.split("-").reverse().join("/")}, après ce dernier jour : supprimez d'abord cet avenant, puis terminez le contrat.`,
      );
  }
  const clash = others.find((x) => x.startDate > c.startDate && x.startDate <= endDate && !later.includes(x));
  if (clash)
    throw new TeamError(
      `Un autre contrat commence le ${clash.startDate.split("-").reverse().join("/")} : la fin doit être avant cette date.`,
    );
  // Mois clos : la nouvelle fin ne peut pas retirer ou ajouter des jours payés dans un mois clôturé.
  const [lo, hi] = [endDate, (later.at(-1) ?? c).endDate ?? "9999-12-31"].sort() as [string, string];
  if (lo !== hi)
    await assertEmployeePeriodOpen(
      dbx,
      ctx.organizationId,
      c.employeeId,
      { from: addDays(lo, 1), to: hi },
      [emp.establishmentId],
      (m) => new TeamError(m),
    );
  return dbx.transaction(
    async (
      tx,
    ): Promise<{
      employeeId: string;
      exited: ExitOutcome | null;
      shiftsLeft: { count: number; first: string } | null;
      absencesLeft: { count: number; first: string } | null;
      /** Dates d'effet des avenants retirés, qui n'auront pas lieu. */
      removed: string[];
    }> => {
      // Le salarié d'abord, puis son contrat : même ordre qu'un transfert, sinon les deux gestes se bloquent (C12-074).
      await tenirSalarie(tx, ctx.organizationId, c.employeeId);
      await assertSameVersions(tx, c.employeeId, all, c.id);
      const removed = later.map((x) => x.startDate);
      // Le dernier d'abord : chaque avenant tient celui qu'il modifie.
      for (const x of [...later].reverse()) {
        await cancelPendingSignatures(tx, ctx.organizationId, x.id);
        await tx.delete(schema.employeeContracts).where(eq(schema.employeeContracts.id, x.id));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "contract.delete",
          entityType: "employee_contract",
          entityId: x.id,
          establishmentId: emp.establishmentId,
          before: x,
          reason: `Départ le ${endDate.split("-").reverse().join("/")}, avant sa date d'effet`,
        });
      }
      const [row] = await tx
        .update(schema.employeeContracts)
        .set({ endDate, endReason: input.endReason, updatedAt: new Date() })
        .where(eq(schema.employeeContracts.id, c.id))
        .returning();
      const next = await tx
        .select({ id: schema.employeeContracts.id })
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.employeeId, c.employeeId),
            sql`${schema.employeeContracts.startDate} > ${endDate}`,
          ),
        );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "contract.end",
        entityType: "employee_contract",
        entityId: c.id,
        before: c,
        after: row,
      });
      // Shifts déjà posés après le dernier jour, sans contrat suivant : ils restent au planning, le responsable est prévenu.
      const shiftsLeft = next.length ? null : await shiftsAfter(tx, ctx.organizationId, c.employeeId, endDate);
      // Fin passée sans contrat suivant : sortie des effectifs, accès ALTAIR et code PIN retirés (une fin à venir est traitée par le planificateur).
      if (next.length || endDate >= today())
        return {
          employeeId: c.employeeId,
          exited: null,
          shiftsLeft,
          absencesLeft: next.length ? null : await absencesAfter(tx, ctx.organizationId, c.employeeId, endDate),
          removed,
        };
      await tx
        .update(schema.employees)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.employees.id, c.employeeId));
      return {
        employeeId: c.employeeId,
        exited: emp.archivedAt ? null : await offboardEmployee(tx, ctx, emp),
        shiftsLeft,
        // Sorti des effectifs : ses absences d'après ne comptent déjà plus nulle part.
        absencesLeft: null,
        removed,
      };
    },
  );
}
