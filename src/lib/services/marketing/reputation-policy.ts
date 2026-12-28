/**
 * Règles de réponse aux avis (v0.90, ADR-100) : action par note (1 à 5 ★), ton, langue, mots interdits, alerte e-mail,
 * responsable désigné. Réglées pour l'organisation et, au besoin, surchargées par établissement (même modèle que les seuils
 * d'achat, ADR-090). Champ vide = hériter (établissement → organisation → défaut).
 * Droits : `reviews.view` (lecture), `reviews.manage` (écriture). Le réglage de l'organisation est refusé à un accès restreint.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  PermissionDeniedError,
  assertPermission,
  hasPermission,
  memberSubject,
  type AccessContext,
  type Role,
} from "@/lib/auth/permissions";
import {
  ReputationPolicyError,
  checkTemplate,
  parsePolicyInput,
  resolvePolicy,
  findForbiddenWords,
  type EffectivePolicy,
  type Level,
  type LevelKey,
  type PolicyRow,
} from "@/lib/reputation/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export { ReputationPolicyError } from "@/lib/reputation/rules";
const P = schema.reputationPolicies;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const rowOf = (r: typeof P.$inferSelect | undefined): PolicyRow | null =>
  r
    ? {
        levels: r.levels ?? {},
        tone: r.tone,
        language: r.language,
        forbiddenWords: r.forbiddenWords ?? null,
        emailAlerts: r.emailAlerts,
        escalateTo: r.escalateTo,
      }
    : null;

async function loadRows(organizationId: string, establishmentIds: string[], dbx: DB | Tx) {
  // L'accueil lisait la ligne de la société une fois par restaurant (C12-318).
  const org = await parAffichage(dbx, ["règles d'avis", organizationId], async () =>
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, organizationId), isNull(P.establishmentId))),
  );
  const ests = establishmentIds.length
    ? await dbx
        .select()
        .from(P)
        .where(and(eq(P.organizationId, organizationId), inArray(P.establishmentId, establishmentIds)))
    : [];
  return { org: rowOf(org[0]), byEst: new Map(ests.map((r) => [r.establishmentId!, rowOf(r)!])) };
}

/**
 * Réglages effectifs par établissement (et `.org` = niveau organisation), sans contrôle de droits : réservé aux services
 * qui ont déjà vérifié la permission et le périmètre.
 */
export async function reputationPolicyFor(
  ctx: Pick<AccessContext, "organizationId">,
  establishmentIds: string[],
  dbx: DB | Tx = defaultDb,
): Promise<Map<string, EffectivePolicy> & { org: EffectivePolicy }> {
  const { org, byEst } = await loadRows(ctx.organizationId, establishmentIds, dbx);
  const out = new Map(establishmentIds.map((id) => [id, resolvePolicy(org, byEst.get(id) ?? null)])) as Map<
    string,
    EffectivePolicy
  > & { org: EffectivePolicy };
  out.org = resolvePolicy(org, null);
  return out;
}

/** Valeurs effectives (et leur origine) pour l'organisation (establishmentId null) ou un établissement, plus la signature et le réglage parent. */
export async function getReputationPolicy(ctx: AccessContext, establishmentId: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.view");
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  const { org, byEst } = await loadRows(ctx.organizationId, establishmentId ? [establishmentId] : [], dbx);
  const own = establishmentId ? (byEst.get(establishmentId) ?? null) : org;
  let signature: string | null = null;
  if (establishmentId) {
    const [s] = await dbx
      .select({ signature: schema.reputationSettings.signature })
      .from(schema.reputationSettings)
      .where(
        and(
          eq(schema.reputationSettings.establishmentId, establishmentId),
          eq(schema.reputationSettings.organizationId, ctx.organizationId),
        ),
      );
    signature = s?.signature ?? null;
  }
  return {
    effective: resolvePolicy(org, establishmentId ? own : null),
    parent: resolvePolicy(establishmentId ? org : null, null),
    own,
    organization: org,
    signature,
  };
}

/** Membres (rôle et établissements) d'une organisation, avec leur accès éventuel à un établissement donné. */
export async function membersWithAccess(dbx: DB | Tx, organizationId: string, establishmentId: string | null) {
  const M = schema.memberships,
    ME = schema.membershipEstablishments;
  const rows = await dbx
    .select({
      id: schema.users.id,
      displayName: schema.users.displayName,
      email: schema.users.email,
      role: M.role,
      pa: M.permissionsAdded,
      pr: M.permissionsRemoved,
      all: M.allEstablishments,
      membershipId: M.id,
    })
    .from(M)
    .innerJoin(schema.users, eq(schema.users.id, M.userId))
    .where(and(eq(M.organizationId, organizationId), isNull(schema.users.disabledAt)))
    .orderBy(schema.users.displayName);
  const restricted = rows.filter((r) => !r.all).map((r) => r.membershipId);
  const links =
    establishmentId && restricted.length
      ? await dbx
          .select({ m: ME.membershipId })
          .from(ME)
          .where(and(inArray(ME.membershipId, restricted), eq(ME.establishmentId, establishmentId)))
      : [];
  const linked = new Set(links.map((l) => l.m));
  // establishmentId null : accès à tous les établissements exigé.
  return rows.map((r) => ({
    id: r.id,
    displayName: r.displayName,
    email: r.email,
    role: r.role as Role,
    subject: memberSubject({ role: r.role, permissionsAdded: r.pa, permissionsRemoved: r.pr }),
    access: r.all || (establishmentId !== null && linked.has(r.membershipId)),
  }));
}

/** Responsables possibles pour un établissement (ou l'organisation) : `reviews.manage` et accès à l'établissement. */
async function assignees(dbx: DB | Tx, organizationId: string, establishmentId: string | null) {
  return (await membersWithAccess(dbx, organizationId, establishmentId))
    .filter((m) => m.access && hasPermission(m.subject, "reviews.manage"))
    .map(({ id, displayName, role }) => ({ id, displayName, role }));
}

/** Menu « Transmettre à… » et validation du responsable désigné. */
export async function reviewAssignees(ctx: AccessContext, establishmentId: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  // null = réglage de l'organisation : responsables ayant accès à tous les établissements (refusé à un accès restreint).
  if (establishmentId) await requireEstablishment(ctx, establishmentId, dbx);
  else if (ctx.establishmentIds !== null) throw new PermissionDeniedError("reviews.manage");
  return assignees(dbx, ctx.organizationId, establishmentId);
}

/** Vrai si la personne peut toujours recevoir une transmission pour cet établissement (droits relus). Interne. */
export async function isValidAssignee(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string | null,
  userId: string,
) {
  return (await assignees(dbx, organizationId, establishmentId)).some((a) => a.id === userId);
}

/**
 * Destinataires internes d'une alerte ou d'une transmission (interne) : membres dont le rôle est dans `roles`, qui ont accès
 * à l'établissement et peuvent lire les avis. Sans contrôle de droits de l'appelant.
 */
export async function reviewRecipients(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  roles: readonly Role[],
) {
  return (await membersWithAccess(dbx, organizationId, establishmentId))
    .filter((m) => m.access && roles.includes(m.role) && hasPermission(m.subject, "reviews.view"))
    .map(({ id, displayName, email, role }) => ({ id, displayName, email, role }));
}

export type ReputationPolicySaveInput = Parameters<typeof parsePolicyInput>[0];

/** Enregistre le réglage de l'organisation ou d'un établissement (et, pour un établissement, la signature des réponses). */
export const saveReputationPolicy = recommenceSiDoublon(saveReputationPolicyUneFois);
async function saveReputationPolicyUneFois(ctx: AccessContext, input: ReputationPolicySaveInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "reviews.manage");
  const v = parsePolicyInput(input);
  // Le réglage de l'organisation s'applique à tous les établissements : refusé à un accès restreint.
  if (v.establishmentId === null && ctx.establishmentIds !== null) throw new PermissionDeniedError("reviews.manage");
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  if (v.signature !== undefined && v.establishmentId === null)
    throw new ReputationPolicyError("La signature se règle par établissement.");
  if (v.escalateTo && !(await isValidAssignee(dbx, ctx.organizationId, v.establishmentId, v.escalateTo)))
    throw new ReputationPolicyError(
      "Responsable invalide : il doit pouvoir gérer les avis et accéder à cet établissement (à tous, pour le réglage de l'organisation).",
    );
  const where = and(
    eq(P.organizationId, ctx.organizationId),
    v.establishmentId ? eq(P.establishmentId, v.establishmentId) : isNull(P.establishmentId),
  );
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(P).where(where).for("update");
    // Mots interdits hérités : un modèle personnalisé qui en contient un est refusé aussi.
    if (v.forbiddenWords === null && v.establishmentId) {
      const inherited = (await reputationPolicyFor(ctx, [], tx)).org.forbiddenWords;
      for (const [k, l] of Object.entries(v.levels)) {
        const bad = findForbiddenWords(`${l?.template ?? ""} ${(l?.keywords ?? []).join(" ")}`, inherited);
        if (bad.length) throw new ReputationPolicyError(`Le modèle ${k} ★ contient un mot interdit : « ${bad[0]} ».`);
      }
    }
    const values = {
      levels: v.levels,
      tone: v.tone,
      language: v.language,
      forbiddenWords: v.forbiddenWords,
      emailAlerts: v.emailAlerts,
      escalateTo: v.escalateTo,
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    const [row] = before
      ? await tx.update(P).set(values).where(eq(P.id, before.id)).returning()
      : await tx
          .insert(P)
          .values({ ...values, organizationId: ctx.organizationId, establishmentId: v.establishmentId })
          .returning();
    let signature: { before: string | null; after: string | null } | undefined;
    if (v.establishmentId && v.signature !== undefined) {
      const S = schema.reputationSettings;
      const [s] = await tx
        .select({ signature: S.signature })
        .from(S)
        .where(eq(S.establishmentId, v.establishmentId))
        .for("update");
      await tx
        .insert(S)
        .values({
          establishmentId: v.establishmentId,
          organizationId: ctx.organizationId,
          signature: v.signature,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: S.establishmentId,
          set: { signature: v.signature, updatedBy: ctx.userId, updatedAt: new Date() },
        });
      signature = { before: s?.signature ?? null, after: v.signature };
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.policy",
      entityType: v.establishmentId ? "establishment" : "organization",
      entityId: v.establishmentId ?? ctx.organizationId,
      before: { ...(rowOf(before) ?? {}), ...(signature ? { signature: signature.before } : {}) },
      after: { ...rowOf(row), ...(signature ? { signature: signature.after } : {}) },
    });
    return row!;
  });
}

/**
 * Page « Règles de réponses » simplifiée (v0.329, Jonas 11/12/2026) : une réponse par note, 5 ★ à 1 ★, publiée telle quelle.
 * N'écrit que les textes de l'établissement : action, mots-clés, ton, langue, mots interdits, alertes et signature déjà
 * enregistrés restent intacts. Texte vide = réponse écrite par ALTAIR (règles héritées).
 */
export const saveReplyTexts = recommenceSiDoublon(saveReplyTextsUneFois);
async function saveReplyTextsUneFois(
  ctx: AccessContext,
  establishmentId: string,
  texts: Partial<Record<LevelKey, string>>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reviews.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const where = and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId));
  return dbx.transaction(async (tx) => {
    const [before] = await tx.select().from(P).where(where).for("update");
    const eff = (await reputationPolicyFor(ctx, [establishmentId], tx)).get(establishmentId)!;
    const levels: PolicyRow["levels"] = { ...(before?.levels ?? {}) };
    for (const k of ["5", "4", "3", "2", "1"] as LevelKey[]) {
      if (!(k in texts)) continue;
      const text = (texts[k] ?? "").replace(/\r\n/g, "\n").trim();
      const own = levels[k];
      if (text) {
        checkTemplate(text, Number(k));
        const bad = findForbiddenWords(text, eff.forbiddenWords);
        if (bad.length) throw new ReputationPolicyError(`La réponse ${k} ★ contient un mot interdit : « ${bad[0]} ».`);
        levels[k] = { ...(own ?? {}), action: own?.action ?? eff.levels[Number(k) as Level].action, template: text };
      } else if (own) levels[k] = { ...own, template: null };
    }
    const values = { levels, updatedBy: ctx.userId, updatedAt: new Date() };
    const [row] = before
      ? await tx.update(P).set(values).where(eq(P.id, before.id)).returning()
      : await tx
          .insert(P)
          .values({ ...values, organizationId: ctx.organizationId, establishmentId })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "review.policy",
      entityType: "establishment",
      entityId: establishmentId,
      before: rowOf(before) ?? {},
      after: rowOf(row) ?? {},
    });
    return row!;
  });
}
