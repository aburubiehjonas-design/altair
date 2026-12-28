/** Xiaohongshu : publications (écriture, validation, suivi) et chiffres recopiés. AUCUN appel à Xiaohongshu. */
import { dejaFait } from "@/lib/marketing/deja-fait";
import { versionXhs, CHANGE_AVANT_SAISIE, CHANGE_AVANT_VALIDATION } from "@/lib/marketing/version-vue";
import { and, eq, lt, desc, inArray, gte, isNull, ne, or, sql } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { pluriel } from "@/lib/format/pluriel";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { isHHMM, parisInstant, parisDay, imageLooksWhole } from "@/lib/social/rules";
import { loadImageSafe } from "@/lib/images/safe-image";
import { withoutInvisible, asText, asTexts } from "@/lib/web/action-args";
import { type Figure } from "@/lib/finance/data-status";
import { dishKey } from "@/lib/xiaohongshu/dishes";
import {
  type XhsStatus,
  isKind,
  cleanTags,
  firstBlocking,
  checkPost,
  PHOTOS_MAX,
  len,
  commentReminder,
  type Metric,
  METRICS,
  parseCount,
} from "@/lib/xiaohongshu/rules";
import {
  P,
  XiaohongshuError,
  isUuid,
  M,
  PHOTO_MIMES,
  loadProfile,
  type Row,
  loadPost,
  notFound,
  F,
  type XhsProfile,
} from "@/lib/services/marketing/xiaohongshu-commun";

const EDITABLE: XhsStatus[] = ["a_valider", "prete"];

const RECENT_MS = 90 * 86_400_000;
/** Publiées avant les 90 jours de `listXhsPosts`, les 100 plus récentes (tour 115) : elles n'étaient plus visibles nulle part. */
export async function listXhsOlder(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: P.id, title: P.title, label: P.label, publishedAt: P.publishedAt, scheduledAt: P.scheduledAt })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        eq(P.status, "publiee"),
        lt(P.publishedAt, new Date(now.getTime() - RECENT_MS)),
      ),
    )
    .orderBy(desc(P.publishedAt))
    .limit(100);
}

/** À venir (les plus proches d'abord), puis publiées des 90 derniers jours (les plus récentes d'abord). */
export async function listXhsPosts(ctx: AccessContext, establishmentId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  const mine = and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, e.id));
  const [waiting, published] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(mine, inArray(P.status, ["a_valider", "prete", "programmee"])))
      // Les plus lointaines d'abord : jamais confirmées, 200 anciennes cachaient toutes les nouvelles (tour 181).
      .orderBy(desc(P.scheduledAt))
      .limit(200),
    dbx
      .select()
      .from(P)
      .where(and(mine, eq(P.status, "publiee"), gte(P.publishedAt, new Date(now.getTime() - RECENT_MS))))
      .orderBy(desc(P.publishedAt))
      .limit(200),
  ]);
  return { waiting: waiting.reverse(), published };
}

export interface XhsPostInput {
  id?: string | null;
  establishmentId: string;
  kind: string;
  label: string;
  title: string;
  body: string;
  /** Traduction du texte proposé, vide si le chinois a été modifié. */
  french: string;
  hashtags: string[];
  mediaIds: string[];
  /** « AAAA-MM-JJ » et « HH:MM », heure de Paris. */
  day: string;
  time: string;
  /** Nom chinois écrit par le restaurant pour un plat : gardé pour la prochaine fois. */
  dish?: { name: string; zh: string } | null;
  /** Empreinte de la publication affichée (`versionXhs`) : modifiée depuis par un collègue, rien n'est écrasé. */
  vue?: string | null;
}

/**
 * Saisie reçue en objet et non en formulaire : `asForm` ne passe pas dessus (tour 57). Mêmes gardes ici : un champ absent
 * devient vide, et les caractères invisibles d'un copier-coller partent (le caractère nul faisait échouer l'enregistrement).
 */
function cleanInput(input: XhsPostInput): XhsPostInput {
  const t = (v: unknown) => withoutInvisible(asText(v));
  const dish = input?.dish;
  return {
    ...input,
    id: input?.id ? asText(input.id) : null,
    establishmentId: asText(input?.establishmentId),
    label: t(input?.label),
    title: t(input?.title),
    body: t(input?.body),
    french: t(input?.french),
    hashtags: asTexts(input?.hashtags).map(withoutInvisible),
    mediaIds: asTexts(input?.mediaIds),
    day: asText(input?.day),
    time: asText(input?.time),
    dish: dish ? { ...dish, name: t(dish.name), zh: t(dish.zh) } : dish,
  };
}
/** Programme une publication (ou modifie une publication pas encore publiée) : prête, avec sa sonnerie. */
export async function saveXhsPost(ctx: AccessContext, raw: XhsPostInput, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const input = cleanInput(raw);
  const e = await requireEstablishment(ctx, input.establishmentId, dbx);
  if (!isKind(input.kind)) throw new XiaohongshuError("Choisissez le sujet de la publication.");
  const ids = [...new Set(input.mediaIds)];
  if (!ids.every(isUuid)) throw new XiaohongshuError("Photo introuvable.", { code: "introuvable" });
  const at =
    /^\d{4}-\d{2}-\d{2}$/.test(input.day) && !Number.isNaN(Date.parse(input.day)) && isHHMM(input.time)
      ? parisInstant(input.day, input.time)
      : null;
  if (at && at.getTime() > now.getTime() + 366 * 86_400_000)
    throw new XiaohongshuError("Choisissez une date dans l'année qui vient.");
  const title = input.title.trim(),
    body = input.body.replaceAll("\r\n", "\n").trim(),
    hashtags = cleanTags(input.hashtags);
  const bad = firstBlocking(
    checkPost({ kind: input.kind, title, body, tags: hashtags, photos: ids.length, at, now, closedDays: [] }),
  );
  if (bad) throw new XiaohongshuError(`${bad.label}.`);
  if (ids.length > PHOTOS_MAX) throw new XiaohongshuError(`${PHOTOS_MAX} photos au plus.`);
  const found = await dbx
    .select({ id: M.id })
    .from(M)
    .where(
      and(
        eq(M.organizationId, ctx.organizationId),
        inArray(M.id, ids),
        isNull(M.archivedAt),
        ne(M.source, "produit"),
        inArray(M.mime, PHOTO_MIMES),
        or(isNull(M.establishmentId), eq(M.establishmentId, e.id)),
      ),
    );
  if (found.length !== ids.length)
    throw new XiaohongshuError("Une photo n'est plus dans Mes photos : choisissez-en une autre.", {
      code: "introuvable",
    });
  const label = input.label.trim().slice(0, 160) || "Publication";
  const zh = input.dish?.zh.trim() ?? "",
    key = input.dish ? dishKey(input.dish.name).slice(0, 120) : "";
  return dbx.transaction(async (tx) => {
    const profile = await loadProfile(ctx.organizationId, e.id, tx);
    const values = {
      kind: input.kind,
      label,
      title,
      body,
      french: input.french.trim().slice(0, 4000) || null,
      hashtags,
      mediaIds: ids,
      scheduledAt: at!,
      status: "prete",
      remindAt: profile.remindPublish ? at! : null,
      approvedBy: ctx.userId,
      updatedAt: now,
    };
    let id = input.id ?? null;
    let before: Row | null = null;
    if (id) {
      before = await loadPost(ctx, id, tx, true);
      if (before.establishmentId !== e.id) throw notFound();
      if (input.vue && input.vue !== versionXhs(before)) {
        // Même enregistrement renvoyé après une coupure de réseau : déjà fait.
        if (versionXhs({ ...values, scheduledAt: at! }) === versionXhs(before)) return id;
        throw new XiaohongshuError(CHANGE_AVANT_SAISIE, { code: "conflit" });
      }
      const done = await tx
        .update(P)
        .set(values)
        .where(and(eq(P.id, id), inArray(P.status, EDITABLE)))
        .returning({ id: P.id });
      if (!done.length) throw new XiaohongshuError("Cette publication ne peut plus être modifiée.");
    } else {
      // Réponse perdue par le réseau puis nouvel essai, ou double appui (appli MARKETING, tour 28) : même texte et mêmes
      // photos enregistrés depuis moins de 10 minutes, rien n'est ajouté (deux sonneries pour une publication).
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`xhs_post:${e.id}`}))`);
      const recent = await tx
        .select({ mediaIds: P.mediaIds })
        .from(P)
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            eq(P.establishmentId, e.id),
            eq(P.title, title),
            eq(P.body, body),
            inArray(P.status, ["prete", "programmee", "publiee"]),
            gte(P.createdAt, sql`now() - interval '10 minutes'`),
          ),
        );
      if (recent.some((r) => r.mediaIds.join() === ids.join()))
        throw new XiaohongshuError("Cette publication est déjà prévue (enregistrée à l'instant) : rien n'est ajouté.");
      const [r] = await tx
        .insert(P)
        .values({ ...values, organizationId: ctx.organizationId, establishmentId: e.id, createdBy: ctx.userId })
        .returning({ id: P.id });
      id = r!.id;
    }
    if (key && /\p{Script=Han}/u.test(zh) && len(zh) <= 20 && profile.dishNames[key] !== zh) {
      // Ligne tenue avant la relecture (C12-054) : deux publications enregistrées en même temps gardent leurs deux noms.
      await tx
        .insert(F)
        .values({ establishmentId: e.id, organizationId: ctx.organizationId, updatedBy: ctx.userId })
        .onConflictDoNothing();
      const [cur] = await tx
        .select({ dishNames: F.dishNames })
        .from(F)
        .where(and(eq(F.establishmentId, e.id), eq(F.organizationId, ctx.organizationId)))
        .for("update");
      const dishNames = { ...cur?.dishNames, [key]: zh };
      if (cur && Object.keys(dishNames).length <= 500)
        await tx.update(F).set({ dishNames, updatedBy: ctx.userId, updatedAt: now }).where(eq(F.establishmentId, e.id));
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "xiaohongshu.post_update" : "xiaohongshu.post_create",
      entityType: "xiaohongshu_post",
      entityId: id,
      before: before
        ? { title: before.title, scheduledAt: before.scheduledAt.toISOString(), status: before.status }
        : null,
      after: { title, scheduledAt: at!.toISOString(), status: "prete", photos: ids.length },
    });
    return id;
  });
}

/** Change l'état d'une publication, seulement depuis un des états attendus (deux clics ne comptent qu'une fois). */
async function move(
  ctx: AccessContext,
  id: string,
  action: string,
  from: readonly XhsStatus[],
  change: (r: Row, profile: XhsProfile) => Partial<typeof P.$inferInsert>,
  now: Date,
  dbx: DB,
) {
  assertPermission(ctx, "marketing.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadPost(ctx, id, tx, true);
    // Ligne tenue : l'état lu ici est encore le bon à l'écriture. Dire ce qui s'est passé, pas « a changé d'état ».
    if (!from.includes(r.status as XhsStatus)) throw new XiaohongshuError(dejaFait("publication", r.status));
    const profile = await loadProfile(ctx.organizationId, r.establishmentId, tx);
    const set = change(r, profile);
    await tx
      .update(P)
      .set({ ...set, updatedAt: now })
      .where(eq(P.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "xiaohongshu_post",
      entityId: r.id,
      before: { status: r.status },
      after: { status: set.status ?? r.status, remindAt: set.remindAt?.toISOString() ?? null },
    });
    return { ...r, remindComments: profile.remindComments };
  });
}
const needAccount = (p: XhsProfile) => {
  if (!p.linked) throw new XiaohongshuError("Reliez d'abord le compte Xiaohongshu (Réglages › Connexions).");
};

export const approveXhsPost = (
  ctx: AccessContext,
  id: string,
  now = new Date(),
  dbx: DB = defaultDb,
  vue?: string | null,
) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_approve",
    ["a_valider"],
    (r, p) => {
      if (vue && vue !== versionXhs(r)) throw new XiaohongshuError(CHANGE_AVANT_VALIDATION, { code: "conflit" });
      if (r.scheduledAt.getTime() < now.getTime())
        throw new XiaohongshuError("L'heure prévue est passée : ouvrez la publication et choisissez une autre date.");
      return { status: "prete", approvedBy: ctx.userId, remindAt: p.remindPublish ? r.scheduledAt : null };
    },
    now,
    dbx,
  );

export const cancelXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_cancel",
    ["a_valider", "prete", "programmee"],
    () => ({ status: "annulee", remindAt: null, commentsAt: null, commentsDue: false }),
    now,
    dbx,
  );

/** « Annuler » touché par erreur se rattrape pendant deux jours. */
const RESTORE_MS = 48 * 3_600_000;
const cancelledLately = (now: Date) =>
  and(
    eq(P.status, "annulee"),
    gte(P.updatedAt, new Date(now.getTime() - RESTORE_MS)),
    // Les propositions qu'ALTAIR écarte seul ont leur date passée depuis deux jours : elles ne reviennent pas ici.
    gte(P.scheduledAt, new Date(now.getTime() - 86_400_000)),
  );

/** Annulées depuis moins de deux jours (les dernières d'abord). */
export async function listXhsCancelled(
  ctx: AccessContext,
  establishmentId: string,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, e.id), cancelledLately(now)))
    .orderBy(desc(P.updatedAt))
    .limit(10);
}

/**
 * « Remettre » (appli MARKETING, tour 64) : une proposition d'ALTAIR annulée par erreur était perdue, la même origine
 * n'étant jamais préparée deux fois. Déjà validée par une personne, elle redevient à publier ; sinon elle attend sa validation.
 */
export async function restoreXhsPost(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.manage");
  const p = await loadPost(ctx, id, dbx);
  const photos = await dbx
    .select({ id: M.id })
    .from(M)
    .where(and(eq(M.organizationId, ctx.organizationId), inArray(M.id, p.mediaIds), isNull(M.archivedAt)));
  if (photos.length !== new Set(p.mediaIds).size)
    throw new XiaohongshuError("Une photo n'est plus dans Mes photos : préparez une nouvelle publication.", {
      code: "introuvable",
    });
  return move(
    ctx,
    id,
    "xiaohongshu.post_restore",
    ["annulee"],
    (r, profile) => {
      const ahead = r.scheduledAt.getTime() > now.getTime();
      return r.approvedBy
        ? { status: "prete", remindAt: profile.remindPublish && ahead ? r.scheduledAt : null, commentsStep: 0 }
        : { status: "a_valider", remindAt: null, commentsStep: 0 };
    },
    now,
    dbx,
  );
}

/** « C'est publié » : la personne l'a publiée dans Xiaohongshu ; les rappels de commentaires commencent. */
export const markXhsPublished = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_published",
    ["prete", "programmee"],
    (r, p) => {
      needAccount(p);
      // Programmée sur le site officiel : elle est parue à l'heure prévue, et ses rappels courent déjà.
      const there = r.status === "programmee" && r.scheduledAt.getTime() <= now.getTime();
      return {
        status: "publiee",
        publishedAt: there ? r.scheduledAt : now,
        remindAt: null,
        ...(there ? {} : { commentsStep: 0, commentsDue: false, commentsAt: commentReminder(now, 0) }),
      };
    },
    now,
    dbx,
  );

/** « C'est programmé là-bas » : le site officiel la publiera à l'heure prévue ; ALTAIR ne sonne plus pour publier. */
export const markXhsScheduledThere = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_scheduled_there",
    ["prete"],
    (r, p) => {
      needAccount(p);
      if (r.scheduledAt.getTime() <= now.getTime())
        throw new XiaohongshuError("L'heure prévue est passée : touchez « C'est publié ».");
      return { status: "programmee", remindAt: null, commentsStep: 0, commentsAt: commentReminder(r.scheduledAt, 0) };
    },
    now,
    dbx,
  );

/**
 * « Pas encore publiée » (appli MARKETING, tour 33) : « C'est publié » touché trop tôt, ou le site officiel ne l'a pas fait
 * paraître. Elle redevient à publier, sans rappel de commentaires ; des chiffres déjà recopiés prouvent qu'elle est parue.
 */
export const reopenXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_reopen",
    ["publiee", "programmee"],
    (r, p) => {
      if (r.statsAt)
        throw new XiaohongshuError("Des chiffres sont déjà recopiés pour cette publication : elle est bien parue.");
      return {
        status: "prete",
        publishedAt: null,
        remindAt: p.remindPublish && r.scheduledAt.getTime() > now.getTime() ? r.scheduledAt : null,
        commentsStep: 0,
        commentsAt: null,
        commentsDue: false,
      };
    },
    now,
    dbx,
  );

/** « Me le rappeler dans une heure ». */
export const snoozeXhsPost = (ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) =>
  move(
    ctx,
    id,
    "xiaohongshu.post_snooze",
    ["prete"],
    () => ({ remindAt: new Date(now.getTime() + 3_600_000) }),
    now,
    dbx,
  );

export async function xhsCommentsSeen(ctx: AccessContext, id: string, now = new Date(), dbx: DB = defaultDb) {
  return move(
    ctx,
    id,
    "xiaohongshu.comments_seen",
    ["publiee", "programmee"],
    () => ({ commentsDue: false }),
    now,
    dbx,
  );
}

/** Publications dont les commentaires sont à regarder maintenant, les plus récentes d'abord : ce sont elles qui en reçoivent. */
export async function xhsCommentsToSee(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const e = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        eq(P.establishmentId, e.id),
        eq(P.commentsDue, true),
        inArray(P.status, ["publiee", "programmee"]),
      ),
    )
    .orderBy(desc(P.scheduledAt))
    .limit(50);
}

/* ──────────────── Statistiques recopiées ──────────────── */

export async function saveXhsStats(
  ctx: AccessContext,
  id: string,
  raw: Partial<Record<Metric, string>>,
  now = new Date(),
  dbx: DB = defaultDb,
) {
  const set: Partial<Record<Metric, number | null>> = {};
  for (const m of METRICS) {
    const v = parseCount(raw[m.code] ?? "");
    if (v === undefined) throw new XiaohongshuError(`${m.label} : écrivez un nombre entier, ou laissez vide.`);
    set[m.code] = v;
  }
  assertPermission(ctx, "marketing.manage");
  await dbx.transaction(async (tx) => {
    const r = await loadPost(ctx, id, tx, true);
    if (r.status !== "publiee") throw new XiaohongshuError("Cette publication n'est pas encore publiée.");
    await tx
      .update(P)
      .set({ ...set, statsAt: Object.values(set).some((v) => v !== null) ? now : null, updatedAt: now })
      .where(eq(P.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "xiaohongshu.stats",
      entityType: "xiaohongshu_post",
      entityId: r.id,
      before: { views: r.views, likes: r.likes, saves: r.saves, comments: r.comments },
      after: set,
    });
  });
}

/** Totaux des publications publiées sur la période ; un indicateur jamais recopié reste « Donnée manquante ». */
export function xhsFigures(
  rows: readonly Pick<Row, "id" | "publishedAt" | "statsAt" | Metric>[],
  period: { from: string; to: string },
  now: Date,
): Figure[] {
  const list = rows.filter(
    (r) => r.publishedAt && parisDay(r.publishedAt) >= period.from && parisDay(r.publishedAt) <= period.to,
  );
  return METRICS.map((m) => {
    const known = list.filter((r) => r[m.code] !== null);
    const last = known
      .map((r) => r.statsAt?.toISOString() ?? "")
      .sort()
      .at(-1);
    return {
      key: `xiaohongshu.${m.code}`,
      label: m.label,
      value: known.length ? known.reduce((a, r) => a + BigInt(r[m.code]!), 0n).toString() : null,
      unit: "count",
      status: known.length ? "real_unvalidated" : "missing",
      reliability: known.length ? "medium" : "none",
      formula: `Somme de « ${m.label} » recopiée pour chaque publication publiée`,
      sources: ["Chiffres recopiés à la main depuis l'application Xiaohongshu"],
      period,
      lastSyncAt: last || null,
      computedAt: now.toISOString(),
      validation: "not_applicable",
      evidence: known.map((r) => r.id),
      warnings: !list.length
        ? ["Aucune publication publiée sur la période."]
        : known.length && known.length < list.length
          ? [`Recopié pour ${pluriel(known.length, "publication")} sur ${list.length} : total partiel.`]
          : [],
      isDemo: false,
    } satisfies Figure;
  });
}

/* ──────────────── Photos au format 1080 × 1440 ──────────────── */

/** Photo recadrée au centre en 1080 × 1440 (3:4), JPEG ; null si illisible. */
export async function toXhsPhoto(data: Buffer): Promise<Buffer | null> {
  if (!imageLooksWhole(data)) return null;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const img = await loadImageSafe(data);
    const W = 1080,
      H = 1440;
    const k = Math.max(W / img.width, H / img.height);
    const w = img.width * k,
      h = img.height * k;
    const c = createCanvas(W, H),
      g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, W, H);
    g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    return Buffer.from(await c.encode("jpeg", 90));
  } catch (e) {
    console.warn("[xiaohongshu] photo illisible", e);
    return null;
  }
}

export async function readXhsPhoto(ctx: AccessContext, id: string, n: number, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const p = await loadPost(ctx, id, dbx);
  const media = Number.isInteger(n) && n >= 1 ? p.mediaIds[n - 1] : undefined;
  if (!media) return null;
  const [m] = await dbx
    .select({ data: M.data })
    .from(M)
    .where(and(eq(M.id, media), eq(M.organizationId, ctx.organizationId)));
  return m ? toXhsPhoto(m.data) : null;
}
