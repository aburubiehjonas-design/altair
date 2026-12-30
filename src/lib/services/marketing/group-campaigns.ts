/**
 * Campagnes de groupe (v0.638, audit Marketing lot 5, MKX-18). Le siège écrit une fois une actualité Google et/ou une
 * publication Instagram/Facebook ; chaque établissement reçoit sa version (marqueurs {etablissement}, {ville}) « à
 * valider » dans ses files habituelles, la relit, l'adapte et la valide ou la refuse. Rien ne part sans cette validation.
 * Le budget est un montant PRÉVU par établissement, additionné pour le groupe : ALTAIR ne dépense rien.
 */
import { photosCoupees } from "@/lib/services/marketing/photos-coupees";
import { PUBLICATION_TROP_LOIN, publicationTropLoin } from "@/lib/format/date-lointaine";
import { SUMMARY_MAX } from "@/lib/google-posts/rules";
import { texteTropLong } from "@/lib/format/trop-long";
import { PICKER_MAX } from "@/lib/social/photo-order";
import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { writeAudit } from "@/lib/services/core/audit";
import { parseEuro } from "@/lib/ops/service";
import {
  CAMPAIGN_TITLE_MAX,
  CampaignError,
  adaptCampaignText,
  campaignBudget,
  campaignSiteState,
  checkCampaignText,
  type CampaignSiteState,
} from "@/lib/marketing/campaign";
import { establishmentConnections, locationOf } from "@/lib/services/marketing/google-connection";
import { GooglePostError } from "@/lib/services/marketing/google-posts-commun";
import { inPublishHours, OUT_OF_HOURS } from "@/lib/google/publishing";
import { draftCampaignGooglePost, parseLocalDateTime } from "@/lib/services/marketing/google-posts";
import { META_PROVIDER, SocialError } from "@/lib/services/marketing/social-commun";
import { encoreVisible } from "@/lib/services/marketing/deja-annonce";
import { announcesClosure } from "@/lib/social/deja-dit";
import { closedDays } from "@/lib/services/marketing/post-facts";
import { MAX_CAPTION, parisDay } from "@/lib/social/rules";
import { draftCampaignSocialPost } from "@/lib/services/marketing/social";
import { tellPostToApprove } from "@/lib/services/marketing/social-envoi";
import { membersWithAccess } from "@/lib/services/marketing/reputation-policy";
import { notify } from "@/lib/services/core/feedback";

export { CampaignError };
const GC = schema.groupCampaigns,
  GS = schema.groupCampaignSites;

export type GroupCampaignInput = {
  title: string;
  googleText?: string | null;
  socialCaption?: string | null;
  networks?: string[];
  mediaId?: string | null;
  scheduledAt: string;
  sites: { establishmentId: string; budget?: string | null }[];
};

const known = (e: unknown) =>
  e instanceof CampaignError || e instanceof GooglePostError || e instanceof SocialError ? e.message : null;

export async function createGroupCampaign(
  ctx: AccessContext,
  input: GroupCampaignInput,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{
  id: string;
  created: number;
  notes: string[];
  /** Restaurants qui l'ont reçue pour un jour où ils sont notés fermés (C04-343). */
  closed: string[];
}> {
  assertPermission(ctx, "marketing.manage");
  const title = input.title.trim();
  if (!title || title.length > CAMPAIGN_TITLE_MAX)
    throw new CampaignError(`Nom de campagne requis (${CAMPAIGN_TITLE_MAX} caractères au plus).`);
  const googleText = input.googleText?.trim() ? checkCampaignText(input.googleText, "Actualité Google") : null;
  const socialCaption = input.socialCaption?.trim()
    ? checkCampaignText(input.socialCaption, "Instagram / Facebook")
    : null;
  if (googleText && googleText.length > SUMMARY_MAX)
    throw new CampaignError(texteTropLong("Texte de l'actualité Google", googleText.length, SUMMARY_MAX));
  if (socialCaption && socialCaption.length > MAX_CAPTION)
    throw new CampaignError(texteTropLong("Texte Instagram / Facebook", socialCaption.length, MAX_CAPTION));
  if (!googleText && !socialCaption) throw new CampaignError("Écrivez une actualité Google ou une publication.");
  if (googleText) assertPermission(ctx, "reviews.manage");
  if (socialCaption && !input.mediaId) throw new CampaignError("Choisissez une photo pour Instagram / Facebook.");
  const siteIds = [...new Set(input.sites.map((s) => s.establishmentId))];
  if (!siteIds.length) throw new CampaignError("Choisissez au moins un établissement.");
  let at: Date;
  try {
    at = parseLocalDateTime(input.scheduledAt);
  } catch {
    throw new CampaignError("Date et heure de publication invalides.");
  }
  if (at.getTime() < now.getTime() + 15 * 60_000)
    throw new CampaignError("Laissez au moins 15 minutes aux établissements pour valider.");
  // Google n'envoie rien la nuit : l'actualité paraîtrait le lendemain, ou jamais (C04-378).
  if (googleText && !inPublishHours(at)) throw new CampaignError(OUT_OF_HOURS);
  if (publicationTropLoin(at, now)) throw new CampaignError(PUBLICATION_TROP_LOIN);
  const sites: { e: Awaited<ReturnType<typeof requireEstablishment>>; budget: string | null }[] = [];
  for (const id of siteIds) {
    const e = await requireEstablishment(ctx, id, dbx);
    const raw = input.sites.find((s) => s.establishmentId === id)?.budget ?? null;
    let budget: string | null;
    try {
      budget = parseEuro(raw, `Budget prévu ${e.name}`);
    } catch (err) {
      throw new CampaignError((err as Error).message);
    }
    sites.push({ e, budget });
  }
  // Même date pour tous, autre calendrier : le siège et l'établissement l'apprenaient trop tard (C04-343).
  const day = parisDay(at),
    shut = new Set<string>();
  // La campagne annonce elle-même la fermeture : rien à signaler (C04-389).
  const says = [googleText, socialCaption].every((x) => !x || announcesClosure(x));
  for (const { e } of says ? [] : sites)
    if ((await closedDays(ctx.organizationId, e.id, day, day, dbx)).length) shut.add(e.id);
  const google = googleText
    ? new Set(
        (await establishmentConnections(ctx.organizationId, dbx))
          .filter((c) => c.establishmentId && locationOf(c))
          .map((c) => c.establishmentId!),
      )
    : new Set<string>();
  const meta = socialCaption
    ? new Set(
        (
          await dbx
            .select({ id: schema.integrationConnections.establishmentId })
            .from(schema.integrationConnections)
            .where(
              and(
                eq(schema.integrationConnections.organizationId, ctx.organizationId),
                eq(schema.integrationConnections.provider, META_PROVIDER),
                eq(schema.integrationConnections.status, "connected"),
                isNotNull(schema.integrationConnections.secretEnc),
              ),
            )
        ).map((r) => r.id),
      )
    : new Set<string | null>();

  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      title,
      googleText,
      socialCaption,
      networks: socialCaption ? (input.networks ?? []) : [],
      mediaId: socialCaption ? input.mediaId! : null,
      scheduledAt: at,
      createdBy: ctx.userId,
    };
    // Envoi refait après une coupure de réseau : mêmes textes, même heure, mêmes établissements = la campagne déjà créée.
    const deja = await dejaSaisi(tx, GC, `campagne-groupe:${ctx.organizationId}`, saisie);
    if (deja) {
      const before = await tx.select().from(GS).where(eq(GS.campaignId, deja.id));
      if (before.length === sites.length && sites.every((s) => before.some((b) => b.establishmentId === s.e.id)))
        return {
          id: deja.id,
          created: before.filter((b) => b.googlePostId || b.socialPostId).length,
          notes: sites.flatMap(({ e }) => {
            const note = before.find((b) => b.establishmentId === e.id)!.note;
            return note ? [`${e.name} : ${note}`] : [];
          }),
          closed: sites.flatMap(({ e }) => {
            const b = before.find((x) => x.establishmentId === e.id)!;
            return shut.has(e.id) && (b.googlePostId || b.socialPostId) ? [e.name] : [];
          }),
        };
    }
    const [c] = await tx.insert(GC).values(saisie).returning({ id: GC.id });
    const id = c!.id;
    const notes: string[] = [],
      closed: string[] = [];
    let created = 0;
    for (const { e, budget } of sites) {
      const site = { name: e.name, city: e.city ?? null };
      const problems: string[] = [];
      let googlePostId: string | null = null,
        socialPostId: string | null = null;
      if (googleText) {
        if (!google.has(e.id)) problems.push("pas de fiche Google reliée");
        else
          try {
            const summary = adaptCampaignText(googleText, site);
            googlePostId = await draftCampaignGooglePost(ctx, e.id, { summary, scheduledAt: at, campaignId: id }, tx);
          } catch (err) {
            const m = known(err);
            if (!m) throw err;
            problems.push(`Google : ${m}`);
          }
      }
      if (socialCaption) {
        if (!meta.has(e.id)) problems.push("Instagram / Facebook non relié");
        else
          try {
            const caption = adaptCampaignText(socialCaption, site);
            socialPostId = await draftCampaignSocialPost(
              ctx,
              {
                establishmentId: e.id,
                mediaId: input.mediaId!,
                networks: input.networks ?? [],
                caption,
                scheduledAt: at,
                campaignId: id,
              },
              tx,
            );
          } catch (err) {
            const m = known(err);
            if (!m) throw err;
            problems.push(`Réseaux : ${m}`);
          }
      }
      if (googlePostId || socialPostId) {
        created++;
        if (shut.has(e.id)) closed.push(e.name);
      }
      // Sans ce mot, l'établissement n'apprenait la campagne qu'en ouvrant la page, souvent trop tard (C04-260).
      const from = `Campagne du groupe « ${title} »${shut.has(e.id) ? ", prévue un jour où votre restaurant est noté fermé" : ""}`;
      if (googlePostId) {
        const to = (await membersWithAccess(tx, ctx.organizationId, e.id))
          .filter((m) => m.access && m.id !== ctx.userId && hasPermission(m.subject, "reviews.manage"))
          .map((m) => m.id);
        await notify(tx, ctx.organizationId, to, {
          kind: "google_post_a_valider",
          establishmentId: e.id,
          title: "Actualité Google à valider",
          body: `${from} : relisez, adaptez si besoin, puis validez avant l'heure prévue. Sans validation, elle ne sera pas publiée.`,
          href: `/reputation/actualites/${googlePostId}`,
        });
      }
      if (socialPostId)
        await tellPostToApprove(tx, ctx.organizationId, ctx.userId, { id: socialPostId, establishmentId: e.id, from });
      const note = problems.length ? problems.join(" ; ") : null;
      if (note) notes.push(`${e.name} : ${note}`);
      await tx.insert(GS).values({
        campaignId: id,
        organizationId: ctx.organizationId,
        establishmentId: e.id,
        googlePostId,
        socialPostId,
        budget,
        note,
      });
    }
    // Aucun établissement ne l'a reçue : rien n'est gardé, le formulaire reste rempli pour corriger (C04-127).
    if (!created) throw new CampaignError(`Campagne non créée. ${notes.join(" · ")}`);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "group_campaign.create",
      entityType: "group_campaign",
      entityId: id,
      after: {
        title,
        sites: sites.length,
        created,
        scheduledAt: at.toISOString(),
        google: !!googleText,
        social: !!socialCaption,
      },
    });
    return { id, created, notes, closed };
  });
}

export type GroupCampaignSiteView = {
  establishmentId: string;
  name: string;
  state: CampaignSiteState;
  google: { id: string; status: string } | null;
  social: { id: string; status: string } | null;
  budget: string | null;
  note: string | null;
};

/** Campagnes du groupe, avec l'état de chaque établissement accessible et le budget prévu consolidé. */
export async function listGroupCampaigns(ctx: AccessContext, limit = 20, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  if (ctx.establishmentIds !== null && !ctx.establishmentIds.length) return [];
  const campaigns = await dbx
    .select()
    .from(GC)
    .where(
      and(
        eq(GC.organizationId, ctx.organizationId),
        // Accès limité à certains restaurants : la limite compte leurs campagnes, pas celles des autres.
        ctx.establishmentIds === null
          ? undefined
          : inArray(
              GC.id,
              dbx
                .select({ id: GS.campaignId })
                .from(GS)
                .where(
                  and(
                    eq(GS.organizationId, ctx.organizationId),
                    inArray(GS.establishmentId, [...ctx.establishmentIds]),
                  ),
                ),
            ),
      ),
    )
    .orderBy(desc(GC.scheduledAt))
    .limit(limit);
  if (!campaigns.length) return [];
  const rows = await dbx
    .select({
      s: GS,
      name: schema.establishments.name,
      // Parue puis retirée, d'ici ou directement chez Google ou Meta : le siège la croyait encore en ligne (C04-387).
      google: sql<
        string | null
      >`case when ${schema.googlePosts.status} = 'publie' and ${schema.googlePosts.googleState} = 'DELETED' then 'retire' else ${schema.googlePosts.status} end`,
      social: sql<
        string | null
      >`case when ${schema.socialPosts.status} in ('publie', 'partiel') and not ${encoreVisible} then 'retire' else ${schema.socialPosts.status} end`,
    })
    .from(GS)
    .innerJoin(schema.establishments, eq(schema.establishments.id, GS.establishmentId))
    .leftJoin(schema.googlePosts, eq(schema.googlePosts.id, GS.googlePostId))
    .leftJoin(schema.socialPosts, eq(schema.socialPosts.id, GS.socialPostId))
    .where(
      and(
        eq(GS.organizationId, ctx.organizationId),
        inArray(
          GS.campaignId,
          campaigns.map((c) => c.id),
        ),
        ...(ctx.establishmentIds === null ? [] : [inArray(GS.establishmentId, [...ctx.establishmentIds])]),
      ),
    );
  const canBudget = hasPermission(ctx, "marketing.manage");
  return campaigns
    .map((c) => {
      const sites: GroupCampaignSiteView[] = rows
        .filter((r) => r.s.campaignId === c.id)
        .map((r) => ({
          establishmentId: r.s.establishmentId,
          name: r.name,
          // Une publication supprimée (lien remis à vide) compte comme annulée.
          state: campaignSiteState(r.s.googlePostId ? r.google : null, r.s.socialPostId ? r.social : null),
          google: r.s.googlePostId && r.google ? { id: r.s.googlePostId, status: r.google } : null,
          social: r.s.socialPostId && r.social ? { id: r.s.socialPostId, status: r.social } : null,
          budget: canBudget ? r.s.budget : null,
          note: r.s.note,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "fr"));
      const count = (s: CampaignSiteState) => sites.filter((x) => x.state === s).length;
      return {
        id: c.id,
        title: c.title,
        googleText: c.googleText,
        socialCaption: c.socialCaption,
        networks: c.networks,
        scheduledAt: c.scheduledAt,
        sites,
        counts: {
          aValider: count("a_valider"),
          valide: count("valide"),
          publie: count("publie"),
          partiel: count("partiel"),
          echec: count("echec"),
          expire: count("expire"),
          retire: count("retire"),
          annule: count("annule"),
        },
        budget: canBudget ? campaignBudget(sites.map((s) => s.budget)) : null,
      };
    })
    .filter((c) => c.sites.length);
}

/** Photos partagées par tout le groupe (photothèque sans établissement) : les seules proposées pour une campagne. */
export async function sharedCampaignPhotos(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "marketing.view");
  const M = schema.mediaAssets;
  const mine = and(
    eq(M.organizationId, ctx.organizationId),
    isNull(M.establishmentId),
    isNull(M.archivedAt),
    inArray(M.mime, ["image/jpeg", "image/png", "image/webp"]),
    ne(M.source, "produit"),
  );
  const [photos, [all]] = await Promise.all([
    dbx.select({ id: M.id, title: M.title }).from(M).where(mine).orderBy(desc(M.createdAt)).limit(PICKER_MAX),
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(M)
      .where(mine),
  ]);
  const cut = await photosCoupees(
    ctx.organizationId,
    photos.map((p) => p.id),
    dbx,
  );
  return { photos: photos.filter((p) => !cut.has(p.id)), total: all!.n - cut.size };
}
