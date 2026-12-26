import { and, eq, notExists, sql, gte, desc, lt, exists, inArray, asc } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import {
  type AccessContext,
  PermissionDeniedError,
  type Permission,
  hasPermission,
  canAccessEstablishment,
} from "@/lib/auth/permissions";
import { isMalformedId, NotFoundError } from "@/lib/errors";
import { INTENTIONS, type IntentionId, INTENTION } from "@/lib/ialtair/intentions";
import { peutDemander } from "@/lib/ialtair/droits";
import { QUESTION_MAX } from "@/lib/ialtair/texte";
import { type Reponse, relireReponse, enTexte } from "@/lib/ialtair/reponse";
import { type ModuleView, viewOf } from "@/lib/modules/packs";
import { loadAccessContext } from "@/lib/services/core/access";
import { listEstablishments } from "@/lib/services/account/structure";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { CONVERSATION_DAYS } from "@/lib/privacy/retention";
import { AI_DELETE_ACTION } from "@/lib/services/steering/ai-budget";
import { connu } from "@/lib/format/dictionnaire";
import { C, M, IaltairError, PAR_MINUTE, PAR_JOUR, MODELE } from "@/lib/services/steering/ialtair-base";
import { sujetPermis, bloc } from "@/lib/services/steering/ialtair-exemples";
import { type Vue, repondre } from "@/lib/services/steering/ialtair";

/* ───────── Historique ───────── */

const verifier = (ctx: AccessContext) => {
  if (!peutDemander(ctx)) throw new PermissionDeniedError("ai.use");
};
const aMoi = (ctx: AccessContext) => and(eq(C.organizationId, ctx.organizationId), eq(C.userId, ctx.userId));

/**
 * Pendant une assistance, l'équipe ALTAIR ne lit que les conversations ouvertes en assistance : celles de la personne
 * restent privées, comme une conversation que la personne a reprise ensuite (C13-044).
 */
const ASSISTANCE = "assistance";
const lisibles = (ctx: AccessContext, dbx: DB) =>
  inAssistance()
    ? and(
        aMoi(ctx),
        notExists(
          dbx
            .select({ un: sql`1` })
            .from(M)
            .where(
              and(
                eq(M.conversationId, C.id),
                eq(M.role, "assistant"),
                sql`NOT coalesce(${M.tools} @> ${JSON.stringify([{ name: ASSISTANCE }])}::jsonb, false)`,
              ),
            ),
        ),
      )
    : aMoi(ctx);

async function maConversation(ctx: AccessContext, id: string, dbx: DB) {
  try {
    const [c] = await dbx
      .select()
      .from(C)
      .where(and(lisibles(ctx, dbx), eq(C.id, id)));
    if (c) return c;
  } catch (e) {
    if (!isMalformedId(e)) throw e;
  }
  throw new NotFoundError("Conversation introuvable.");
}

/**
 * Droits qui changent le contenu d'une réponse au-delà de ceux de son sujet : motif d'une absence (donnée de santé), solde de
 * banque d'un compte rendu, sujets réunis dans « ce que je dois faire ». Enregistrés avec la réponse (C13-092).
 */
const DROITS_LUS: readonly Permission[] = [
  ...new Set<Permission>([
    ...INTENTIONS.flatMap((i) => i.droits),
    "team.sensitive",
    "documents.view",
    "accounting.view",
  ]),
];
const droitsDe = (ctx: AccessContext) => DROITS_LUS.filter((p) => hasPermission(ctx, p));
/** Réponses d'avant la v0.1383, sans leurs droits : ces sujets pouvaient montrer plus que le droit de leur page. */
const SUJETS_MELES = new Set<IntentionId>(["a_faire", "absences"]);

/** Droits retirés ou établissement fermé depuis la réponse : le bloc enregistré n'est plus montré. */
function relireAvecDroits(ctx: AccessContext, view: ModuleView, r: Reponse, outils: unknown): Reponse {
  const hors = sitesDe(outils).some((id) => !canAccessEstablishment(ctx, id));
  const droits = listeDe(outils, "droits");
  const perdu = droits?.some((p) => !hasPermission(ctx, p as Permission)) ?? false;
  const masque = (id: IntentionId) =>
    sujetPermis(ctx, view, id) !== "oui" ||
    ((hors || perdu) && (INTENTION[id].droits.length > 0 || id === "a_faire")) ||
    (!droits && SUJETS_MELES.has(id) && droitsDe(ctx).length < DROITS_LUS.length);
  return {
    ...r,
    blocs: r.blocs.map((b) =>
      connu(INTENTION, b.sujet) && masque(b.sujet)
        ? bloc({
            sujet: "refus",
            titre: b.titre,
            texte: "Vos accès ont changé depuis cette réponse : elle est masquée. Posez de nouveau la question.",
          })
        : b,
    ),
  };
}
/** Liste enregistrée avec la réponse (« sites », « droits ») ; `null` si elle n'y est pas. */
const listeDe = (outils: unknown, nom: string): string[] | null => {
  const o = Array.isArray(outils)
    ? (outils as { name?: string; input?: unknown }[]).find((x) => x?.name === nom)
    : null;
  return Array.isArray(o?.input) ? (o.input as unknown[]).filter((x): x is string => typeof x === "string") : null;
};
const sitesDe = (outils: unknown) => listeDe(outils, "sites") ?? [];

export interface MessageLu {
  id: string;
  auteur: "personne" | "ialtair";
  texte: string;
  reponse: Reponse | null;
  le: Date;
}

/** Pose une question et enregistre l'échange dans la conversation de la personne. */
export async function demander(
  ctx: AccessContext,
  input: { question: string; conversationId?: string | null },
  vue: Vue,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ conversationId: string }> {
  verifier(ctx);
  const question = input.question.replace(/\s+/g, " ").trim();
  if (question.length < 2) throw new IaltairError("Écrivez votre question.");
  if (question.length > QUESTION_MAX)
    throw new IaltairError(`Question trop longue : ${QUESTION_MAX} caractères au plus.`);
  const conv = input.conversationId ? await maConversation(ctx, input.conversationId, dbx) : null;

  const depuis = (ms: number) => new Date(now.getTime() - ms);
  const [n] = await dbx
    .select({
      minute: sql<number>`count(*) FILTER (WHERE ${M.createdAt} > ${depuis(60_000).toISOString()}::timestamptz)::int`,
      jour: sql<number>`count(*)::int`,
    })
    .from(M)
    .innerJoin(C, eq(C.id, M.conversationId))
    .where(and(aMoi(ctx), eq(M.role, "user"), gte(M.createdAt, depuis(86_400_000))));
  if ((n?.minute ?? 0) >= PAR_MINUTE) throw new IaltairError("Beaucoup de questions d'un coup : attendez une minute.");
  if ((n?.jour ?? 0) >= PAR_JOUR) throw new IaltairError(`${PAR_JOUR} questions par jour au plus : réessayez demain.`);

  const [dernier] = conv
    ? await dbx
        .select({ tools: M.tools })
        .from(M)
        .where(and(eq(M.conversationId, conv.id), eq(M.role, "assistant")))
        .orderBy(desc(M.createdAt))
        .limit(1)
    : [];
  const avant = dernier ? (relireReponse(dernier.tools)?.contexte ?? null) : null;
  const reponse = await repondre(ctx, question, vue, avant, now);
  const sites = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);

  return dbx.transaction(async (tx) => {
    const id =
      conv?.id ??
      (
        await tx
          .insert(C)
          .values({ organizationId: ctx.organizationId, userId: ctx.userId, title: question.slice(0, 80) })
          .returning({ id: C.id })
      )[0]!.id;
    const commun = { organizationId: ctx.organizationId, conversationId: id };
    const t = new Date();
    await tx.insert(M).values([
      { ...commun, role: "user", content: question, createdAt: t },
      {
        ...commun,
        role: "assistant",
        content: enTexte(reponse),
        tools: [
          { name: "ialtair", input: reponse },
          { name: "sites", input: reponse.contexte?.etablissement ? [reponse.contexte.etablissement] : sites },
          { name: "droits", input: droitsDe(ctx) },
          ...(inAssistance() ? [{ name: ASSISTANCE, input: true }] : []),
        ],
        model: MODELE,
        // La réponse suit toujours sa question, même enregistrées dans la même milliseconde.
        createdAt: new Date(t.getTime() + 1),
      },
    ]);
    if (conv)
      await tx
        .update(C)
        .set({ updatedAt: t })
        .where(and(aMoi(ctx), eq(C.id, id)));
    // Ménage : ses conversations sans question depuis un an, au fil de l'eau (aucune tâche de fond).
    else await tx.delete(C).where(and(aMoi(ctx), lt(C.updatedAt, depuis(CONVERSATION_DAYS * 86_400_000))));
    return { conversationId: id };
  });
}

const parRegles = (dbx: DB) =>
  exists(
    dbx
      .select({ un: sql`1` })
      .from(M)
      .where(and(eq(M.conversationId, C.id), eq(M.model, MODELE))),
  );

/** Conversations de la personne, la plus récente d'abord (celles de l'ancien assistant à clé ne sont pas reprises). */
export async function listerConversations(ctx: AccessContext, limite = 30, dbx: DB = defaultDb) {
  verifier(ctx);
  return dbx
    .select({ id: C.id, titre: C.title, le: C.updatedAt })
    .from(C)
    .where(and(lisibles(ctx, dbx), parRegles(dbx)))
    .orderBy(desc(C.updatedAt))
    .limit(limite);
}

/** Les 40 derniers échanges d'une conversation. */
export async function lireConversation(
  ctx: AccessContext,
  id: string,
  view: ModuleView,
  dbx: DB = defaultDb,
): Promise<{ id: string; titre: string; messages: MessageLu[] }> {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  const derniers = dbx
    .select({ id: M.id })
    .from(M)
    .where(eq(M.conversationId, c.id))
    .orderBy(desc(M.createdAt))
    .limit(80);
  const rows = await dbx.select().from(M).where(inArray(M.id, derniers)).orderBy(asc(M.createdAt));
  return {
    id: c.id,
    titre: c.title,
    messages: rows.map((m) => {
      const r = m.role === "assistant" ? relireReponse(m.tools) : null;
      return {
        id: m.id,
        auteur: m.role === "user" ? "personne" : "ialtair",
        texte: m.role === "user" ? m.content : "",
        reponse: r ? relireAvecDroits(ctx, view, r, m.tools) : null,
        le: m.createdAt,
      };
    }),
  };
}

/**
 * Ses conversations, pour la copie de ses données (Mon compte). Ses questions lui appartiennent ; les réponses sont les chiffres du
 * restaurant : elles sont relues avec ses accès d'aujourd'hui, comme à l'écran, et rien n'en sort une fois l'accès retiré (C13-155).
 */
export async function copieConversations(userId: string, limite: number, dbx: DB = defaultDb) {
  const O = schema.organizations;
  const rows = await dbx
    .select({
      org: C.organizationId,
      packs: O.modulePacks,
      titre: C.title,
      debut: C.createdAt,
      role: M.role,
      texte: M.content,
      outils: M.tools,
      le: M.createdAt,
    })
    .from(C)
    .innerJoin(O, eq(O.id, C.organizationId))
    .leftJoin(M, eq(M.conversationId, C.id))
    .where(eq(C.userId, userId))
    .orderBy(desc(C.updatedAt), asc(M.createdAt), desc(M.role))
    .limit(limite);
  const acces = new Map<string, AccessContext | null>();
  for (const { org } of rows) if (!acces.has(org)) acces.set(org, await loadAccessContext(userId, org, dbx));
  return rows.map((x) => {
    const ligne = { titre: x.titre, le: x.le ?? x.debut };
    if (x.role === null) return { ...ligne, texte: null };
    if (x.role === "user") return { ...ligne, texte: `Vous : ${x.texte}` };
    const ctx = acces.get(x.org);
    const r = ctx && peutDemander(ctx) ? relireReponse(x.outils) : null;
    const lue = ctx && r ? enTexte(relireAvecDroits(ctx, viewOf({ modulePacks: x.packs }), r, x.outils)) : MASQUEE;
    return { ...ligne, texte: `IA.LTAIR : ${lue}` };
  });
}
const MASQUEE = "Réponse masquée : votre accès à ces chiffres est fermé.";

export async function supprimerConversation(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(C).where(and(aMoi(ctx), eq(C.id, c.id)));
    // Le journal garde le geste, jamais le contenu des questions.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AI_DELETE_ACTION,
      entityType: "ai_conversation",
      entityId: c.id,
    });
  });
}
