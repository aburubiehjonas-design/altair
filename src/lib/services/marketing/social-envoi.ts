import { and, eq, lt, sql, lte, or, gte, asc, inArray, exists, isNotNull, isNull, type SQL } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { moduleOuvert, organisationOuverte } from "@/lib/services/core/access";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  MAX_ATTEMPTS,
  RETRY_WAIT_MIN,
  parisDay,
  type PostKind,
  isPostKind,
  type SocialNetwork,
  type SocialStatus,
} from "@/lib/social/rules";
import {
  UNCERTAIN,
  type MetaFetcher,
  publishInstagramReel,
  publishFacebookVideo,
  publishInstagram,
  publishFacebook,
  MetaError,
  REEL_EXPIRE,
  REEL_ILLISIBLE,
  instagramStats,
  facebookStats,
} from "@/lib/social/meta";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { HELD_FOR, noLongerTrue } from "@/lib/services/marketing/post-facts";
import { socialByHand } from "@/lib/services/marketing/deja-annonce";
import { ALREADY_TOLD, mentionsMoment } from "@/lib/social/deja-dit";
import { liveBookingText } from "@/lib/services/reservations/booking-channels";
import { automationState } from "@/lib/services/steering/automation-state";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { chacun } from "@/lib/ops/chacun";
import {
  type Tx,
  P,
  EN_DOUTE,
  SENDING,
  SENDING_MINUTES,
  doute,
  REEL_CONTAINER,
  empreinte,
  IC,
  META_PROVIDER,
} from "@/lib/services/marketing/social-commun";
import { failedByPage } from "@/lib/services/marketing/social-suivi";
import { getPost, inchangee } from "@/lib/services/marketing/social";
import { confirmMetaRevoked } from "@/lib/services/marketing/social-acces";
import { activeConnection, surAutrePage } from "@/lib/services/marketing/social-connexion";

/* ──────────────── Publication et statistiques (planificateur) ──────────────── */

/** Personnes à prévenir : celles qui gèrent le marketing de cet établissement (droits personnels compris). */
export const marketingManagers = async (organizationId: string, establishmentId: string, dbx: DB | Tx) =>
  (await membersWithAccess(dbx, organizationId, establishmentId))
    .filter((m) => m.access && hasPermission(m.subject, "marketing.manage"))
    .map((m) => m.id);

/**
 * Publication déposée « à valider » par quelqu'un d'autre (campagne du groupe, copie d'un autre restaurant) : l'équipe du
 * restaurant est prévenue, sauf son auteur. Personne ne l'apprenait, et l'heure prévue passait sans rien publier (C04-260).
 */
export async function tellPostToApprove(
  tx: DB | Tx,
  organizationId: string,
  authorId: string,
  p: { id: string; establishmentId: string; from: string },
) {
  const to = (await marketingManagers(organizationId, p.establishmentId, tx)).filter((id) => id !== authorId);
  await notify(tx, organizationId, to, {
    kind: "social_a_valider",
    establishmentId: p.establishmentId,
    title: "Publication Instagram / Facebook à valider",
    body: `${p.from} : relisez, adaptez si besoin, puis validez ou annulez. Rien ne part sans votre accord.`,
    href: `/reseaux-sociaux/${p.id}`,
  });
}

/** Attente entre deux lectures de l'état d'un conteneur Instagram. */
const publishWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const AWAITING_ACCESS =
  "En attente d'accès Meta : rien n'est publié tant que l'application Meta n'est pas validée et reliée.";

/** Au-delà, une publication restée en attente n'est plus envoyée d'elle-même (même règle que les actualités Google). */
export const MAX_LATE_HOURS = 24;
export const TOO_LATE = `Non parue dans les ${MAX_LATE_HOURS} h suivant l'heure prévue : ALTAIR ne l'enverra pas en retard. Changez sa date, ou demandez un nouvel essai pour la publier maintenant.`;
/** Envois par passe ; une publication en attente (accès, image) ne compte pas : elle ne retient jamais les suivantes. */
const SENDS_PER_PASS = 50;

/**
 * Publications restées en attente plus de 24 h (C12-040) : le jour où Meta était relié, toutes partaient d'un coup, même
 * vieilles de plusieurs mois. Elles passent en échec, avec une notification par établissement ; rien n'est effacé. Une
 * publication validée, modifiée ou relancée depuis moins de 24 h garde sa chance.
 */
async function expireLatePosts(now: Date, dbx: DB) {
  const O = schema.organizations;
  const before = new Date(now.getTime() - MAX_LATE_HOURS * 3_600_000);
  const late = and(eq(P.status, "planifie"), lt(P.scheduledAt, before), lt(P.updatedAt, before));
  const places = await dbx
    .selectDistinct({ organizationId: P.organizationId, establishmentId: P.establishmentId })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    .where(and(late, eq(O.isDemo, false), moduleOuvert(P.organizationId, "marketing")));
  let expired = 0;
  const suite = chacun("publications en retard");
  for (const e of places)
    await suite.essayer(`établissement ${e.establishmentId}`, () =>
      dbx.transaction(async (tx) => {
        const rows = await tx
          .update(P)
          .set({
            // Déjà parue sur un réseau : « publiée en partie », comme après les essais épuisés.
            status: sql`CASE WHEN ${P.external} ?| ${P.networks} THEN 'partiel' ELSE 'echec' END`,
            // Envoi interrompu : « regardez sur le réseau », jamais « demandez un nouvel essai » (C12-054).
            lastError: sql`CASE WHEN ${EN_DOUTE} THEN ${UNCERTAIN} ELSE ${TOO_LATE} END`,
            updatedAt: now,
          })
          .where(and(late, eq(P.organizationId, e.organizationId), eq(P.establishmentId, e.establishmentId)))
          .returning({ id: P.id, status: P.status, networks: P.networks, doute: sql<boolean>`${EN_DOUTE}` });
        if (!rows.length) return;
        for (const r of rows)
          await writeAudit(tx, {
            organizationId: e.organizationId,
            userId: null,
            action: "social.post_expire",
            entityType: "social_post",
            entityId: r.id,
            after: { status: r.status, reason: "late" },
          });
        const to = await marketingManagers(e.organizationId, e.establishmentId, tx);
        // La page Instagram ne montre pas celles qui visaient seulement Facebook : une alerte par page (C04-426).
        for (const g of failedByPage(rows, e.establishmentId)) {
          const many = g.count > 1;
          const sur = g.network ? ` sur ${g.network}` : "";
          await notify(tx, e.organizationId, to, {
            kind: "social_echec",
            establishmentId: e.establishmentId,
            title: many ? `${g.count} publications non parues à temps${sur}` : `Publication non parue à temps${sur}`,
            body: rows.some((r) => r.doute && g.ids.includes(r.id))
              ? "Une publication est peut-être déjà en ligne : regardez sur le réseau avant de demander un nouvel essai. Rien n'est envoyé en retard."
              : "L'heure prévue est passée depuis plus d'un jour : rien n'est envoyé en retard. Changez la date ou demandez un nouvel essai.",
            href: g.href,
          });
        }
        expired += rows.length;
      }),
    );
  return { expired, suite };
}

interface Passe {
  now: Date;
  appUrl: string | null;
  dbx: DB;
  fetcher?: MetaFetcher;
  /** Ce que la passe a fait, lu par le planificateur. */
  out: { published: number; waiting: number; failed: number; expired: number };
}
type Publication = NonNullable<Awaited<ReturnType<typeof relire>>>;
type Connexion = NonNullable<Awaited<ReturnType<typeof activeConnection>>>;
/** Annulée, corrigée ou déplacée depuis cette lecture (C12-054) : plus rien ne part de l'ancienne version. */
const planifiee = (p: Publication) => and(eq(P.id, p.id), eq(P.status, "planifie"), inchangee(p.updatedAt));

/**
 * Relue juste avant l'envoi (C12-046) : annulée, corrigée ou déplacée pendant l'envoi des précédentes, c'est son état
 * actuel qui compte, pas celui du début de la passe.
 */
async function relire(id: string, aEnvoyer: SQL | undefined, dbx: DB) {
  const [p] = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      networks: P.networks,
      caption: P.caption,
      publicToken: P.publicToken,
      kind: P.kind,
      source: P.source,
      sourceKey: P.sourceKey,
      createdAt: P.createdAt,
      approvedBy: P.approvedBy,
      mediaIds: P.mediaIds,
      videoToken: sql<
        string | null
      >`(SELECT sv.public_token FROM social_videos sv WHERE sv.id = ${sql`${P.videoId}`} AND sv.status = 'pret')`,
      hasImage: sql<boolean>`${P.image} IS NOT NULL`,
      external: P.external,
      attempts: P.attempts,
      lastError: P.lastError,
      publishedAt: P.publishedAt,
      updatedAt: P.updatedAt,
    })
    .from(P)
    .where(and(eq(P.id, id), aEnvoyer));
  return p;
}

/** Relue par personne : une fermeture ajoutée ou retirée, une photo retirée (C04-211, C04-216), une fête déjà annoncée par l'équipe (C04-369). */
async function retenue(p: Publication, { now, dbx }: Passe): Promise<boolean> {
  const changed = await noLongerTrue(
    {
      organizationId: p.organizationId,
      establishmentId: p.establishmentId,
      source: p.source === "fermeture" ? "horaires" : p.source,
      sourceKey: p.sourceKey,
      mediaIds: p.mediaIds,
      day: parisDay(now),
      announced: { text: p.caption, preparedOn: parisDay(p.createdAt) },
      written: { text: p.caption, at: p.createdAt },
    },
    dbx,
  );
  const told =
    !changed && p.source === "saison" && p.sourceKey
      ? (await socialByHand(p.organizationId, p.establishmentId, now, dbx)).some((x) =>
          mentionsMoment(x.text, p.sourceKey!),
        )
      : false;
  const why = changed ?? (told ? ALREADY_TOLD : null);
  if (!why) return false;
  await dbx.transaction(async (tx) => {
    const r = await tx
      .update(P)
      .set({ status: "a_valider", approvedAt: null, lastError: why, updatedAt: now })
      .where(planifiee(p))
      .returning({ id: P.id });
    if (!r.length) return;
    await writeAudit(tx, {
      organizationId: p.organizationId,
      userId: null,
      action: "social.post_held",
      entityType: "social_post",
      entityId: p.id,
      after: {
        status: "a_valider",
        reason: told ? "told" : (HELD_FOR[why] ?? "calendar"),
      },
    });
    await notify(tx, p.organizationId, await marketingManagers(p.organizationId, p.establishmentId, tx), {
      kind: "social_a_valider",
      establishmentId: p.establishmentId,
      title: "Publication retenue avant son envoi",
      body: `${why} Rien n'est parti.`,
      href: `/reseaux-sociaux/${p.id}`,
    });
  });
  return true;
}

/** Ce qui manque pour l'envoyer maintenant, ou null. */
function ilManque(p: Publication, appUrl: string | null): string | null {
  if (p.kind === "reel" && !p.videoToken) return "Vidéo effacée ou incomplète : programmez-la de nouveau.";
  if (p.kind !== "reel" && !p.hasImage && !p.mediaIds.length)
    return "Image pas encore dessinée : ouvrez le calendrier des réseaux sociaux sur un ordinateur ou une tablette pour la préparer.";
  return appUrl ? null : "Adresse publique du site inconnue (APP_URL) : Meta ne peut pas lire l'image.";
}

/** Envoie sur un réseau. Reel Instagram pas encore prêt : son conteneur est gardé dans `external`, et rend « true ». */
async function envoyerSur(
  n: SocialNetwork,
  p: Publication,
  conn: Connexion,
  external: Publication["external"],
  { appUrl, fetcher }: Passe,
): Promise<boolean> {
  const reel = p.kind === "reel";
  const videoUrl = reel ? `${appUrl}/api/social/video/${p.videoToken}` : "";
  const kind: Exclude<PostKind, "reel"> = isPostKind(p.kind) && p.kind !== "reel" ? p.kind : "post";
  const count = p.mediaIds.length || 1;
  const imageUrls = Array.from(
    { length: count },
    (_, i) => `${appUrl}/api/social/image/${p.publicToken}${i ? `?n=${i + 1}` : ""}`,
  );
  if (reel && n === "instagram") {
    // Reel : Instagram prépare la vidéo ; conteneur gardé pour le passage suivant s'il n'est pas prêt.
    const deja = external[REEL_CONTAINER];
    const autreCompte = !!deja?.compte && deja.compte !== conn.igUserId;
    const r = await publishInstagramReel(
      conn,
      videoUrl,
      p.caption,
      deja && !autreCompte ? { id: deja.id, perime: !!deja.legende && deja.legende !== empreinte(p.caption) } : null,
      fetcher,
      publishWait,
    );
    if ("pending" in r) {
      external[REEL_CONTAINER] = {
        id: r.pending,
        legende: empreinte(p.caption),
        ...(conn.igUserId ? { compte: conn.igUserId } : {}),
      };
      return true;
    } else {
      external[n] = r;
      delete external[REEL_CONTAINER];
    }
  } else if (reel) external[n] = await publishFacebookVideo(conn, videoUrl, p.caption, fetcher);
  else
    external[n] =
      n === "instagram"
        ? await publishInstagram(
            conn,
            // Le fil refuse les photos trop hautes ou trop larges ; Facebook et les stories prennent tout.
            kind === "story" ? imageUrls : imageUrls.map((u) => `${u}${u.includes("?") ? "&" : "?"}cadre=instagram`),
            p.caption,
            kind,
            fetcher,
            publishWait,
          )
        : await publishFacebook(conn, imageUrls, p.caption, kind, fetcher);
  return false;
}

/** Envoie sur chaque réseau où elle n'est pas encore parue ; `external` garde ce qui est paru ou en doute. */
async function envoyerPartout(p: Publication, conn: Connexion, external: Publication["external"], passe: Passe) {
  const { dbx } = passe;
  const errors: string[] = [];
  let retryable = false;
  let pending = false;
  let revoked = false;
  // Lien « Réserver » écrit avant son renouvellement : celui du moment, comme les newsletters et les actualités (C04-355).
  const { text: caption } = await liveBookingText(p.caption, p.organizationId, p.establishmentId, dbx);
  for (const n of p.networks as SocialNetwork[]) {
    if (external[n]) continue;
    const reseau = n === "instagram" ? "Instagram" : "Facebook";
    if (external[doute(n)]) {
      errors.push(`${reseau} : ${UNCERTAIN}`);
      continue;
    }
    // Réservée avant l'envoi. Annulée ou corrigée pendant l'envoi sur l'autre réseau : celui-ci n'est pas envoyé.
    const [reservee] = await dbx
      .update(P)
      .set({ external: { ...external, [SENDING]: { id: n, at: new Date().toISOString() } } })
      .where(planifiee(p))
      .returning({ id: P.id });
    if (!reservee) {
      errors.push(`${reseau} : annulée ou modifiée avant l'envoi.`);
      break;
    }
    try {
      if (await envoyerSur(n, { ...p, caption }, conn, external, passe)) pending = true;
      // Gardé tout de suite : si le serveur s'arrête pendant le réseau suivant, celui-ci n'est pas publié une 2e fois.
      if (external[n]) await dbx.update(P).set({ external }).where(eq(P.id, p.id));
    } catch (e) {
      const me = e instanceof MetaError ? e : new MetaError("Erreur technique pendant la publication.", true);
      if (!(e instanceof MetaError)) console.error("[réseaux sociaux] publication", p.id, e);
      // « Instagram : Instagram est en panne » : le réseau n'est nommé qu'une fois.
      errors.push(me.message.startsWith(`${reseau} `) ? me.message : `${reseau} : ${me.message}`);
      retryable ||= me.retryable;
      revoked ||= me.revoked;
      // Vidéo refusée ou expirée : relire le même conteneur échouerait toujours, le prochain essai en prépare un autre.
      if ([REEL_EXPIRE, REEL_ILLISIBLE].includes(me.message)) delete external[REEL_CONTAINER];
      if (me.message === UNCERTAIN) external[doute(n)] = { id: n, at: new Date().toISOString() };
    }
  }
  return { errors, retryable, pending, revoked };
}

/**
 * La personne a annulé ou modifié la publication pendant l'envoi : sa version reste. On garde seulement ce qui est paru
 * (ou en doute) ; une publication entièrement parue est « publiée », car elle est visible.
 */
const garderParutions = (p: Publication, external: Publication["external"], errors: string[], { now, dbx }: Passe) =>
  dbx.transaction(async (tx) => {
    const [cur] = await tx
      .select({ status: P.status, networks: P.networks })
      .from(P)
      .where(eq(P.id, p.id))
      .for("update");
    if (!cur) return null;
    const parue = cur.networks.some((n) => external[n]);
    const status = cur.networks.every((n) => external[n])
      ? "publie"
      : cur.status !== "planifie" && parue
        ? "partiel"
        : cur.status;
    await tx
      .update(P)
      .set({
        external,
        status,
        ...(status === "planifie" ? {} : { lastError: errors.join(" · ") || null, updatedAt: new Date() }),
        ...(status !== "planifie" && parue ? { publishedAt: heureDeParution(p, external, now) } : {}),
      })
      .where(eq(P.id, p.id));
    return status;
  });

/**
 * Heure de parution : celle du dernier réseau où elle vient de paraître. Un nouvel essai raté sur l'autre la remplaçait, et
 * « vos meilleures heures » se calculaient sur l'heure de l'échec (C12-217).
 */
const heureDeParution = (p: Publication, external: Publication["external"], now: Date) => {
  const parus = (["instagram", "facebook"] as const).filter((n) => external[n]);
  if (parus.some((n) => !p.external[n])) return now;
  return parus.length ? (p.publishedAt ?? now) : null;
};

const ARRET = "Arrêt d'urgence des automatisations actif : rien ne part tant qu'il dure.";
/** Partie de personne : l'arrêt d'urgence des automatisations la retient, comme les actualités Google. */
const deMachine = (p: Pick<Publication, "source" | "approvedBy">) => p.source !== "manuel" && !p.approvedBy;

/** Ce qui retient cette publication, avec les mots à afficher ; null si rien : « Nouvel essai programmé » taisait l'attente. */
export async function postHold(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<string | null> {
  const { establishmentId } = await getPost(ctx, id, dbx);
  const [p] = await dbx
    .select({ source: P.source, approvedBy: P.approvedBy })
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId)));
  if (p && deMachine(p) && (await automationState(ctx.organizationId, dbx)).paused) return ARRET;
  if (!(await activeConnection(ctx.organizationId, establishmentId, dbx)))
    return "Instagram et Facebook ne sont pas reliés : reliez-les (Réglages › Connexions) pour qu'elle parte.";
  return null;
}

/** Une publication dont l'heure est passée : retenue, en attente, ou envoyée puis notée. */
async function publier(id: string, aEnvoyer: SQL | undefined, passe: Passe) {
  const { now, appUrl, dbx, fetcher, out } = passe;
  const p = await relire(id, aEnvoyer, dbx);
  if (!p) return;
  const conn = await activeConnection(p.organizationId, p.establishmentId, dbx);
  const wait = async (msg: string) => {
    if (p.lastError !== msg) await dbx.update(P).set({ lastError: msg }).where(planifiee(p));
    out.waiting++;
  };
  const deLaMachine = deMachine(p);
  if (deLaMachine && (await automationState(p.organizationId, dbx)).paused) return wait(ARRET);
  if (!conn) return wait(AWAITING_ACCESS);
  if (deLaMachine && !Object.keys(p.external ?? {}).length && (await retenue(p, passe))) {
    out.waiting++;
    return;
  }
  const manque = ilManque(p, appUrl);
  if (manque) return wait(manque);
  const { [SENDING]: interrompu, ...external } = p.external;
  if (interrompu?.at && now.getTime() - Date.parse(interrompu.at) < SENDING_MINUTES * 60_000) {
    out.waiting++;
    return;
  }
  if (interrompu) external[doute(interrompu.id)] = interrompu;
  const envoi = await envoyerPartout(p, conn, external, passe);
  const { errors, pending, revoked } = envoi;
  // Vidéo encore en préparation chez Instagram (et rien en erreur) : pas un essai de plus, on repasse plus tard.
  if (pending && !errors.length) {
    const [gardee] = await dbx
      .update(P)
      .set({
        external,
        lastError: "Instagram prépare la vidéo : publication au prochain passage.",
        publishedAt: heureDeParution(p, external, now),
        updatedAt: new Date(),
      })
      .where(planifiee(p))
      .returning({ id: P.id });
    if (!gardee) await garderParutions(p, external, errors, passe);
    out.waiting++;
    return;
  }
  // Vidéo encore en préparation et l'autre réseau en erreur : elle n'est pas abandonnée (C12-054).
  const retryable = envoi.retryable || pending;
  // Accès retiré par Facebook (tour 72) : la publication attend la nouvelle liaison, sans essai perdu ni échec un par un.
  const lost = revoked && (await confirmMetaRevoked(p.organizationId, p.establishmentId, now, dbx, fetcher));
  const attempts = lost ? p.attempts : p.attempts + 1;
  const allDone = p.networks.every((n) => external[n]);
  const anyDone = p.networks.some((n) => external[n]);
  const prevu: SocialStatus = allDone
    ? "publie"
    : lost || (retryable && attempts < MAX_ATTEMPTS)
      ? "planifie"
      : anyDone
        ? "partiel"
        : "echec";
  const [ecrite] = await dbx
    .update(P)
    .set({
      external,
      attempts,
      status: prevu,
      lastError: errors.join(" · ") || null,
      publishedAt: heureDeParution(p, external, now),
      updatedAt: new Date(),
    })
    .where(planifiee(p))
    .returning({ id: P.id });
  const status = ecrite ? prevu : await garderParutions(p, external, errors, passe);
  const enDoute = p.networks.some((n) => external[doute(n)]);
  // Supprimée, ou annulée sans que rien ne soit paru : rien à signaler.
  if (!status || (!ecrite && !anyDone && !enDoute)) return;
  await writeAudit(dbx, {
    organizationId: p.organizationId,
    userId: null,
    action: "social.post_publish",
    entityType: "social_post",
    entityId: p.id,
    after: { status, networks: p.networks.filter((n) => external[n]), errors },
  });
  if (status === "publie") out.published++;
  else if (status !== "planifie") {
    out.failed++;
    try {
      await notify(dbx, p.organizationId, await marketingManagers(p.organizationId, p.establishmentId, dbx), {
        kind: "social_echec",
        establishmentId: p.establishmentId,
        // Réponse de Meta perdue : « non parue » faisait republier ce qui était peut-être déjà en ligne (C12-218).
        title: enDoute
          ? "Publication peut-être parue : à vérifier"
          : anyDone
            ? "Publication parue sur un seul réseau"
            : "Publication non parue",
        body: errors.join(" · ") || "La publication n'a pas pu être envoyée.",
        href: `/reseaux-sociaux/${p.id}`,
      });
    } catch (e) {
      console.error("[réseaux sociaux] notification", e);
    }
  }
}

/**
 * Publie les publications planifiées dont l'heure est passée. Sans connexion Meta vérifiée : rien n'est envoyé, la
 * publication reste planifiée avec la mention « en attente d'accès ». Erreur passagère : jusqu'à 4 essais, de plus en
 * plus espacés (`RETRY_WAIT_MIN`). Un réseau déjà publié n'est jamais republié. Toujours en attente après 24 h : elle ne part
 * plus d'elle-même (`expireLatePosts`).
 */
export async function runSocialPublisher(
  now = new Date(),
  appUrl: string | null,
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
) {
  const O = schema.organizations;
  const late = await expireLatePosts(now, dbx);
  const limite = new Date(now.getTime() - MAX_LATE_HOURS * 3_600_000);
  const aEnvoyer = and(
    eq(P.status, "planifie"),
    lte(P.scheduledAt, now),
    lt(P.attempts, MAX_ATTEMPTS),
    // Après un essai raté, l'attente s'allonge (tour 86). Corrigée par une personne (`lastError` vidé) : elle part sans attendre.
    or(
      eq(P.attempts, 0),
      isNull(P.lastError),
      ...RETRY_WAIT_MIN.map((min, i) =>
        and(eq(P.attempts, i + 1), lte(P.updatedAt, new Date(now.getTime() - min * 60_000))),
      ),
    ),
    // En retard de plus de 24 h : jamais envoyée, même si son passage en échec n'a pas pu s'écrire (C12-047).
    or(gte(P.scheduledAt, limite), gte(P.updatedAt, limite)),
  );
  const due = await dbx
    .select({ id: P.id, establishmentId: P.establishmentId })
    .from(P)
    .innerJoin(O, eq(O.id, P.organizationId))
    // Accès arrêté : personne ne pourrait voir, corriger ni arrêter ce qui part (C16-168).
    .where(and(aEnvoyer, eq(O.isDemo, false), moduleOuvert(P.organizationId, "marketing")))
    .orderBy(asc(P.scheduledAt));
  const out: Passe["out"] = { published: 0, waiting: 0, failed: 0, expired: late.expired };
  const passe: Passe = { now, appUrl, dbx, fetcher, out };
  // Une publication en échec inattendu ne retient pas celles des autres restaurants (C12-038).
  const suite = chacun("publications");
  let faites = 0;
  for (const p of due) {
    if (faites - out.waiting >= SENDS_PER_PASS) break;
    await suite.essayer(`publication ${p.id}`, () => publier(p.id, aEnvoyer, passe), p.establishmentId);
    faites++;
  }
  suite.conclure();
  late.suite.conclure();
  return out;
}

/**
 * Relit chez Meta les statistiques des publications des 30 derniers jours (au plus toutes les 6 heures). `statsAt` est l'heure
 * de l'essai, qui fait tourner la file ; `lu`, dans les chiffres de chaque réseau, celle de la dernière lecture réussie.
 */
export async function refreshSocialStats(
  now = new Date(),
  dbx: DB = defaultDb,
  fetcher?: MetaFetcher,
): Promise<number> {
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      kind: P.kind,
      external: P.external,
      stats: P.stats,
      statsAt: P.statsAt,
      publishedAt: P.publishedAt,
    })
    .from(P)
    .where(
      and(
        inArray(P.status, ["publie", "partiel"]),
        gte(P.publishedAt, new Date(now.getTime() - 30 * 86_400_000)),
        sql`(${P.statsAt} IS NULL OR ${P.statsAt} < ${new Date(now.getTime() - 6 * 3_600_000)})`,
        // Meta débranché : rien à relire, et ces publications prenaient les 50 places de chaque passe (C12-041).
        exists(
          dbx
            .select({ un: sql`1` })
            .from(IC)
            .where(
              and(
                eq(IC.organizationId, P.organizationId),
                eq(IC.establishmentId, P.establishmentId),
                eq(IC.provider, META_PROVIDER),
                eq(IC.status, "connected"),
                isNotNull(IC.secretEnc),
              ),
            ),
        ),
        organisationOuverte(P.organizationId),
      ),
    )
    .orderBy(sql`${P.statsAt} ASC NULLS FIRST`, asc(P.id))
    .limit(50);
  let n = 0;
  const ailleurs = new Map<string, Awaited<ReturnType<typeof surAutrePage>>>();
  const relire = async (r: (typeof rows)[number]) => {
    const conn = await activeConnection(r.organizationId, r.establishmentId, dbx);
    if (!conn) return;
    const key = `${r.establishmentId}:${conn.pageId}`;
    const autre = ailleurs.get(key) ?? (await surAutrePage(r.organizationId, r.establishmentId, conn.pageId, dbx));
    ailleurs.set(key, autre);
    const stats = { ...r.stats };
    // Lus avant que l'heure soit gardée par réseau : ils datent du dernier passage, pas de celui-ci.
    if (r.statsAt)
      for (const [net, v] of Object.entries(stats)) if (!v.lu) stats[net] = { ...v, lu: r.statsAt.toISOString() };
    // Seule la marque est écrite : un nouvel essai sur l'autre réseau peut remplir `external` pendant cette lecture.
    let external: SQL = sql`${P.external}`;
    for (const [net, ext] of Object.entries(r.external)) {
      if ((net !== "instagram" && net !== "facebook") || ext.parAltair) continue;
      // Page changée depuis : illisible avec cet accès, donc ni chiffres neufs ni « retirée » (tour 184).
      if (autre(net, ext.id, r.publishedAt)) continue;
      try {
        const chiffres =
          net === "instagram"
            ? await instagramStats(conn, ext.id, fetcher, r.kind)
            : await facebookStats(conn, ext.id, fetcher);
        stats[net] = { ...chiffres, lu: now.toISOString() };
        if (ext.retiree) external = sql`${external} #- ARRAY[${net}, 'retiree']::text[]`;
      } catch (e) {
        // Retirée sur le réseau, par une personne ou par Meta : ALTAIR la disait encore « publiée » (tour 92). Une story, elle,
        // disparaît toute seule après 24 h.
        if (e instanceof MetaError && e.gone && !ext.retiree && r.kind !== "story")
          external = sql`jsonb_set(${external}, ARRAY[${net}, 'retiree']::text[], to_jsonb(${now.toISOString()}::text), true)`;
        if (!(e instanceof MetaError)) console.error("[réseaux sociaux] statistiques", r.id, e);
      }
    }
    await dbx.update(P).set({ stats, statsAt: now, external }).where(eq(P.id, r.id));
    n++;
  };
  // Une publication en échec inattendu ne retient pas celles des autres restaurants (C04-406).
  const suite = chacun("statistiques des publications");
  for (const r of rows) await suite.essayer(`publication ${r.id}`, () => relire(r), r.establishmentId);
  suite.conclure();
  return n;
}
