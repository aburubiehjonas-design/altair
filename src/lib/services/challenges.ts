/**
 * Challenges commerciaux des serveurs (§12, SALES-CHALLENGE-001 à 003, src/lib/team/challenges.ts).
 * Lecture : « sales.view » + « team.view » (ventes par salarié = donnée personnelle, K-114). Création, suppression :
 * « team.manage » en plus. Écritures auditées, filtrage par organisation, contrôle de l'établissement.
 * Clôture automatique (planificateur) le lendemain de la fin : classement figé, notification au créateur et aux salariés
 * classés qui ont un compte ALTAIR.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { z } from "zod";
import { D } from "@/lib/finance/decimal";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  CHALLENGE_METRICS, CHALLENGE_PRESETS, challengeIllustration, challengeState, scoreText, computeChallenge, isChallengeMetric, isChallengePreset, rankingWindows, timeLeft,
  type ChallengeBoard, type ChallengeLine,
} from "@/lib/team/challenges";
import { listChallengeSales, listServerTickets } from "./sales";
import { serverHours } from "./server-productivity";
import { loadAccessContext } from "./access";
import { dispatchNotification } from "./notification-center";
import { requireEstablishment } from "./scope";
import { writeAudit } from "./audit";

export class ChallengeError extends Error {}
const fr = (d: string) => d.split("-").reverse().join("/");
const C = schema.salesChallenges;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const list = (max: number) => z.union([z.array(z.string()), z.string()]).optional().nullable()
  .transform((v) => (Array.isArray(v) ? v : (v ?? "").split(/[,;\n]/)).map((x) => x.trim()).filter(Boolean).slice(0, max));

export const challengeSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  name: z.string().trim().min(2, "Nom du challenge obligatoire").max(80),
  preset: z.string().optional().nullable().transform((v) => (v && isChallengePreset(v) ? v : "perso")),
  metric: z.string().refine(isChallengeMetric, "Indicateur invalide"),
  keywords: list(20),
  categories: list(10),
  fromDay: z.string().regex(DAY, "Date de début invalide"),
  toDay: z.string().regex(DAY, "Date de fin invalide"),
  rewards: z.array(z.object({ rank: z.number().int().min(1).max(10), label: z.string().trim().max(60) })).max(10).optional().nullable()
    .transform((v) => (v ?? []).filter((r) => r.label)),
  staffVisible: z.union([z.boolean(), z.literal("on"), z.literal(""), z.null()]).optional().transform((v) => v === undefined || v === true || v === "on"),
  targetValue: z.string().trim().optional().nullable().transform((v, c) => {
    const s = (v ?? "").replace(/\s/g, "").replace(",", ".").replace("€", "");
    if (!s) return null;
    if (!/^\d+(\.\d{1,3})?$/.test(s) || Number(s) <= 0) { c.addIssue({ code: "custom", message: "Objectif collectif : nombre positif attendu" }); return z.NEVER; }
    return s;
  }),
}).transform((v) => (v.metric === "ticket_moyen" ? { ...v, keywords: [], categories: [], targetValue: null } : v)).superRefine((v, c) => {
  if (v.toDay < v.fromDay) c.addIssue({ code: "custom", path: ["toDay"], message: "La fin est avant le début" });
  else if (Date.parse(v.toDay) - Date.parse(v.fromDay) > 366 * 86_400_000) c.addIssue({ code: "custom", path: ["toDay"], message: "Un challenge dure au plus un an" });
});
export type ChallengeInput = z.input<typeof challengeSchema>;

function guardRead(ctx: AccessContext) { assertPermission(ctx, "sales.view"); assertPermission(ctx, "team.view"); }
function guardWrite(ctx: AccessContext) { guardRead(ctx); assertPermission(ctx, "team.manage"); }

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ChallengeError("Challenge introuvable.");
  const [c] = await dbx.select().from(C).where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
  if (!c) throw new ChallengeError("Challenge introuvable.");
  await requireEstablishment(ctx, c.establishmentId, dbx);
  return c;
}

export async function createChallenge(ctx: AccessContext, input: ChallengeInput, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const v = challengeSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [r] = await tx.insert(C).values({ organizationId: ctx.organizationId, ...v, createdBy: ctx.userId }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "challenge.create", entityType: "sales_challenge", entityId: r!.id, after: r });
    // V2 §12 : visible tout de suite dans l'application des salariés de l'établissement, avec une notification.
    if (r!.staffVisible) {
      const staff = (await tx.select({ u: schema.employees.userId }).from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, r!.establishmentId), isNull(schema.employees.archivedAt), isNotNull(schema.employees.userId)))).map((x) => x.u!).filter((u) => u !== ctx.userId);
      const reward = r!.rewards.find((w) => w.rank === 1)?.label;
      await dispatchNotification(tx, ctx.organizationId, staff, {
        category: "challenges", kind: "challenge_nouveau", title: `${challengeIllustration(r!.preset)} Nouveau challenge : ${r!.name}`,
        body: `Du ${fr(r!.fromDay)} au ${fr(r!.toDay)}${reward ? ` · 1re place : ${reward}` : ""}`, href: "/moi/challenges",
      });
    }
    return r!;
  });
}

export async function deleteChallenge(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(C).where(eq(C.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "challenge.delete", entityType: "sales_challenge", entityId: id, before });
  });
}

export async function listChallenges(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  guardRead(ctx);
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  return dbx.select({ c: C, est: schema.establishments.name }).from(C).innerJoin(schema.establishments, eq(schema.establishments.id, C.establishmentId))
    .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds))).orderBy(desc(C.toDay), desc(C.createdAt))
    .then((rows) => rows.map((r) => ({ ...r.c, establishmentName: r.est })));
}

/** Classement en direct (ou figé si le challenge est clôturé). */
export async function challengeBoard(ctx: AccessContext, id: string, today: string, dbx: DB = defaultDb) {
  guardRead(ctx);
  const c = await load(ctx, id, dbx);
  // Clôturé et validé : classement figé. Clôturé non validé : recalculé jusqu'à la validation (corrections de caisse prises en compte).
  const board = await liveBoard(ctx, c, dbx);
  const state = challengeState(c, today);
  const rankings = state === "en_cours" ? await Promise.all(rankingWindows(c, today).map(async (w) => ({ ...w, board: await liveBoard(ctx, c, dbx, w) }))) : [];
  return { challenge: c, state, board, rankings };
}

async function liveBoard(ctx: AccessContext, c: typeof C.$inferSelect, dbx: DB, window?: { from: string; to: string }): Promise<ChallengeBoard> {
  const period = window ?? { from: c.fromDay, to: c.toDay };
  if (c.metric === "ticket_moyen") {
    const t = await listServerTickets(ctx, [c.establishmentId], period, dbx);
    const lines: ChallengeLine[] = t.map((x) => ({ establishmentId: x.establishmentId, businessDate: x.businessDate, serverName: x.serverName, product: null, category: null,
      quantity: null, amountHt: x.amountHt ?? "0", lines: x.lines, withoutQuantity: 0, tickets: x.tickets }));
    const servers = await serverHours(ctx, [c.establishmentId], period, lines.map((l) => ({ establishmentId: l.establishmentId, label: l.serverName ?? "" })), dbx);
    return computeChallenge({ establishmentId: c.establishmentId, metric: "ticket_moyen", keywords: [], categories: [], fromDay: period.from, toDay: period.to, rewards: c.rewards, targetValue: null }, lines, servers);
  }
  // Ventes agrégées en base (serveur × produit × famille) : aucune limite de volume, même sur une longue période (TEC-001).
  const sales = await listChallengeSales(ctx, [c.establishmentId], period, dbx);
  const lines: ChallengeLine[] = sales.map((s) => ({ establishmentId: s.establishmentId, businessDate: s.businessDate, serverName: s.serverName, product: s.product, category: s.category, quantity: s.quantity, amountHt: s.amountHt, lines: s.lines, withoutQuantity: s.withoutQuantity }));
  const servers = await serverHours(ctx, [c.establishmentId], period, lines.map((l) => ({ establishmentId: l.establishmentId, label: l.serverName ?? "" })), dbx);
  return computeChallenge({ establishmentId: c.establishmentId, metric: c.metric as never, keywords: c.keywords, categories: c.categories, fromDay: period.from, toDay: period.to, rewards: c.rewards, targetValue: c.targetValue }, lines, servers);
}

/** Records : meilleur score gagnant par modèle de challenge, parmi les challenges clôturés. */
export async function challengeRecords(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  guardRead(ctx);
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  const closed = await dbx.select().from(C).where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds), isNotNull(C.closedAt)));
  const best = new Map<string, { preset: string; metric: string; label: string; holder: string; score: string; challenge: string; toDay: string }>();
  for (const c of closed) {
    const w = (c.results ?? []).find((r) => r.rank === 1 && r.score !== null);
    if (!w) continue;
    const key = `${c.preset}|${c.metric}`;
    const cur = best.get(key);
    if (!cur || Number(w.score) > Number(cur.score)) {
      best.set(key, { preset: c.preset, metric: c.metric, label: CHALLENGE_PRESETS.find((p) => p.code === c.preset)?.label ?? c.name, holder: w.employeeName ?? w.label, score: w.score!, challenge: c.name, toDay: c.toDay });
    }
  }
  return [...best.values()];
}

/**
 * Clôture des challenges terminés (planificateur, une fois par jour) : classement figé avec les droits du créateur,
 * notification du résultat. Un créateur sans droit de lecture : clôturé sans classement (signalé dans les résultats vides).
 */
export async function runChallengeClosing(today: string, dbx: DB = defaultDb, board: typeof liveBoard = liveBoard) {
  const due = await dbx.select().from(C).where(and(isNull(C.closedAt), lt(C.toDay, today)));
  let closed = 0;
  for (const c of due) {
    try {
      const ctx = await loadAccessContext(c.createdBy, c.organizationId, dbx);
      let results: NonNullable<typeof c.results> = [];
      if (ctx) {
        // Créateur sans droit de lecture des ventes : clôturé sans classement. Toute autre erreur (base indisponible…)
        // laisse le challenge ouvert : il sera clôturé à la passe suivante, jamais figé sur un classement vide (TEC-007).
        try {
          const b = await board(ctx, c, dbx);
          results = b.rows.map((r) => ({ rank: r.rank, label: r.label, employeeId: r.employeeId, employeeName: r.employeeName, score: r.score, reward: r.reward }));
        } catch (e) {
          if (!(e instanceof PermissionDeniedError)) throw e;
          results = [];
        }
      }
      await dbx.transaction(async (tx) => {
        const done = await tx.update(C).set({ results, closedAt: new Date() }).where(and(eq(C.id, c.id), isNull(C.closedAt))).returning({ id: C.id });
        if (!done.length) return;
        // V2 §12 : les récompenses ne sont attribuées qu'après la validation finale du responsable (validateChallenge).
        const podium = results.filter((r) => r.rank !== null && r.rank <= 3).map((w) => `${w.rank}. ${w.employeeName ?? w.label}`).join(" · ");
        await dispatchNotification(tx, c.organizationId, [c.createdBy], {
          category: "challenges", kind: "challenge_a_valider", title: `À valider : ${c.name}`,
          body: `${podium || "Aucune vente correspondante sur la période."} · Vérifiez les corrections de caisse puis validez pour attribuer les récompenses.`, href: `/ventes/challenges/${c.id}`,
        });
        await writeAudit(tx, { organizationId: c.organizationId, userId: null, action: "challenge.close", entityType: "sales_challenge", entityId: c.id, after: { results: results.length } });
        closed++;
      });
    } catch (e) { console.error("[challenges] clôture", c.id, e); }
  }
  return { closed };
}

/**
 * Validation finale (V2 §12) : recalcule le classement avec les ventes à jour (annulations, remboursements et corrections
 * de caisse importées depuis la clôture), le fige, attribue les récompenses et prévient les salariés classés.
 */
export async function validateChallenge(ctx: AccessContext, id: string, note: string | null, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const c = await load(ctx, id, dbx);
  if (!c.closedAt) throw new ChallengeError("Le challenge n'est pas terminé : la validation se fait après la clôture.");
  if (c.validatedAt) throw new ChallengeError("Ce challenge est déjà validé.");
  const b = await liveBoard(ctx, c, dbx);
  const results = b.rows.map((r) => ({ rank: r.rank, label: r.label, employeeId: r.employeeId, employeeName: r.employeeName, score: r.score, reward: r.reward }));
  const cleanNote = note?.trim().slice(0, 500) || null;
  await dbx.transaction(async (tx) => {
    const done = await tx.update(C).set({ results, validatedAt: new Date(), validatedBy: ctx.userId, validationNote: cleanNote })
      .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId), isNull(C.validatedAt))).returning({ id: C.id });
    if (!done.length) throw new ChallengeError("Ce challenge vient d'être validé.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "challenge.validate", entityType: "sales_challenge", entityId: id, before: { results: c.results }, after: { results, note: cleanNote } });
    const empIds = results.map((r) => r.employeeId).filter((x): x is string => !!x);
    const users = empIds.length ? (await tx.select({ u: schema.employees.userId }).from(schema.employees)
      .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, empIds), isNotNull(schema.employees.userId)))).map((x) => x.u!) : [];
    const podium = results.filter((r) => r.rank !== null && r.rank <= 3).map((w) => `${w.rank}. ${w.employeeName ?? w.label}${w.reward ? ` (${w.reward})` : ""}`).join(" · ");
    await dispatchNotification(tx, ctx.organizationId, [...new Set([c.createdBy, ...users])], {
      category: "challenges", kind: "challenge_resultat", title: `${challengeIllustration(c.preset)} Résultat : ${c.name}`,
      body: podium || "Aucune vente correspondante sur la période.", href: "/moi/challenges",
    });
  });
}

/** Affiche ou masque un challenge dans l'application des salariés. */
export async function setChallengeStaffVisible(ctx: AccessContext, id: string, visible: boolean, dbx: DB = defaultDb) {
  guardWrite(ctx);
  const c = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.update(C).set({ staffVisible: visible }).where(eq(C.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "challenge.staff_visible", entityType: "sales_challenge", entityId: id, before: { staffVisible: c.staffVisible }, after: { staffVisible: visible } });
  });
}

/* ───────────── Application des salariés (V2 §12) ───────────── */

export type StaffRankLine = { rank: number | null; name: string; me: boolean; score: string | null };
export type StaffChallenge = {
  id: string; name: string; illustration: string; metric: string; metricLabel: string; objective: string; rewards: { rank: number; label: string }[];
  fromDay: string; toDay: string; state: "a_venir" | "en_cours" | "termine"; timeLeft: string; validated: boolean;
  me: { rank: number | null; score: string | null; ahead: string | null; participants: number } | null;
  rankings: { key: string; label: string; lines: StaffRankLine[] }[];
  unavailable: boolean;
};

const shortName = (full: string | null, label: string) => {
  if (!full) return label;
  const [first, ...rest] = full.trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1]!.charAt(0).toUpperCase()}.` : first!;
};

/**
 * Challenges visibles par un salarié (droit « self.view ») : ceux de son établissement, en cours, à venir ou terminés
 * depuis 14 jours. Les ventes sont lues avec les droits du créateur du challenge (comme la clôture). Confidentialité :
 * les autres salariés n'apparaissent qu'avec leur rang et leur prénom ; leur score n'est montré que pour un challenge en
 * quantité (jamais de montant individuel d'un collègue).
 */
export async function myChallenges(ctx: AccessContext, today: string, dbx: DB = defaultDb): Promise<StaffChallenge[]> {
  assertPermission(ctx, "self.view");
  const [me] = await dbx.select({ id: schema.employees.id, establishmentId: schema.employees.establishmentId }).from(schema.employees)
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId), isNull(schema.employees.archivedAt)));
  if (!me) return [];
  const since = new Date(`${today}T12:00:00Z`); since.setUTCDate(since.getUTCDate() - 14);
  const list = await dbx.select().from(C).where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, me.establishmentId), eq(C.staffVisible, true),
    gte(C.toDay, since.toISOString().slice(0, 10)))).orderBy(asc(C.toDay));
  const out: StaffChallenge[] = [];
  for (const c of list) {
    const state = challengeState(c, today);
    const base: StaffChallenge = {
      id: c.id, name: c.name, illustration: challengeIllustration(c.preset), metric: c.metric, metricLabel: CHALLENGE_METRICS.find((m) => m.code === c.metric)?.label ?? c.metric,
      objective: objectiveText(c), rewards: c.rewards, fromDay: c.fromDay, toDay: c.toDay, state, timeLeft: timeLeft(c.toDay, today), validated: !!c.validatedAt,
      me: null, rankings: [], unavailable: false,
    };
    if (state === "a_venir") { out.push(base); continue; }
    const showScore = c.metric === "quantite";
    const toLines = (rows: { rank: number | null; label: string; employeeId: string | null; employeeName: string | null; score: string | null }[]): StaffRankLine[] =>
      rows.map((r) => ({ rank: r.rank, name: shortName(r.employeeName, r.label), me: r.employeeId === me.id, score: r.employeeId === me.id || showScore ? r.score : null }));
    try {
      if (c.validatedAt && c.results) {
        base.rankings = [{ key: "final", label: "Classement final", lines: toLines(c.results) }];
        base.me = personal(c.results, me.id, showScore);
      } else {
        const owner = await loadAccessContext(c.createdBy, c.organizationId, dbx);
        if (!owner) throw new PermissionDeniedError("sales.view");
        const full = await liveBoard(owner, c, dbx);
        base.me = personal(full.rows, me.id, showScore);
        base.rankings = [{ key: "challenge", label: state === "termine" ? "Classement provisoire (à valider)" : "Depuis le début", lines: toLines(full.rows) }];
        if (state === "en_cours") for (const w of rankingWindows(c, today)) base.rankings.push({ key: w.key, label: w.label, lines: toLines((await liveBoard(owner, c, dbx, w)).rows) });
      }
    } catch (e) {
      if (!(e instanceof PermissionDeniedError)) throw e;
      base.unavailable = true;
    }
    out.push(base);
  }
  return out.sort((a, b) => (a.state === b.state ? a.toDay.localeCompare(b.toDay) : a.state === "en_cours" ? -1 : b.state === "en_cours" ? 1 : a.state === "a_venir" ? -1 : 1));
}

function objectiveText(c: typeof C.$inferSelect): string {
  const what = c.keywords.length || c.categories.length ? [...c.keywords, ...c.categories].slice(0, 4).join(", ") : "toutes vos ventes";
  if (c.metric === "quantite") return `Vendre le plus de : ${what}${c.targetValue ? ` · objectif d'équipe ${Number(c.targetValue).toLocaleString("fr-FR")}` : ""}`;
  if (c.metric === "ca_ht") return `Le plus gros chiffre d'affaires HT sur : ${what}`;
  if (c.metric === "ca_heure") return "Le meilleur chiffre d'affaires HT par heure travaillée";
  return "Le meilleur ticket moyen HT";
}

function personal(rows: { rank: number | null; employeeId: string | null; score: string | null }[], empId: string, showScore: boolean): StaffChallenge["me"] {
  const mine = rows.find((r) => r.employeeId === empId);
  if (!mine) return { rank: null, score: null, ahead: null, participants: rows.length };
  let ahead: string | null = null;
  if (showScore && mine.rank && mine.rank > 1 && mine.score !== null) {
    const next = rows.filter((r) => r.rank !== null && r.rank < mine.rank! && r.score !== null).at(-1);
    if (next && next.score !== null) ahead = new D(next.score).minus(mine.score).plus(1).toFixed().replace(".", ",");
  }
  return { rank: mine.rank, score: mine.score, ahead, participants: rows.length };
}

/**
 * Résumé des challenges d'une période (rapports hebdomadaires, briefing du responsable) : challenges qui recoupent la
 * période, podium calculé sur la partie commune (période ∩ challenge). Droits : ceux de la lecture des challenges.
 */
export async function challengesDigest(ctx: AccessContext, establishmentIds: string[], period: { from: string; to: string }, today: string, dbx: DB = defaultDb) {
  guardRead(ctx);
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  const list = await dbx.select().from(C).where(and(eq(C.organizationId, ctx.organizationId), inArray(C.establishmentId, establishmentIds),
    lte(C.fromDay, period.to), gte(C.toDay, period.from))).orderBy(asc(C.toDay));
  const out = [];
  for (const c of list) {
    const w = { from: c.fromDay > period.from ? c.fromDay : period.from, to: c.toDay < period.to ? c.toDay : period.to };
    const b = await liveBoard(ctx, c, dbx, w);
    const podium = b.rows.filter((r) => r.rank !== null && r.rank <= 3).map((r) => `${r.rank}. ${r.employeeName ?? r.label} (${scoreText(c.metric, r.score)})`);
    const state = challengeState(c, today);
    out.push({ id: c.id, name: c.name, illustration: challengeIllustration(c.preset), period: w, podium,
      status: state === "en_cours" ? timeLeft(c.toDay, today) : state === "a_venir" ? "À venir" : c.validatedAt ? "Résultat validé" : "Terminé, à valider" });
  }
  return out;
}
