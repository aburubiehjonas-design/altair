/**
 * Accès Meta retiré (appli MARKETING, tour 72) : mot de passe Facebook changé, application retirée, rôle perdu sur la page.
 * Meta ne prévient pas ALTAIR : la connexion restait « reliée » et chaque publication prévue échouait une par une. L'accès
 * est relu une fois par jour ; retiré, la connexion passe en erreur, une seule notification part et les publications
 * attendent. Redevenu bon sans nouvelle liaison (contrôle de sécurité Facebook levé, panne de Meta), il est repris tout seul.
 *
 * La même lecture suit ce qui change chez Facebook après la liaison (tour 80) : page ou compte Instagram renommés, Instagram
 * remplacé ou détaché de la page. Avant, l'ancien compte restait enregistré et ses publications échouaient.
 *
 * Elle lit aussi la date de fin de l'accès (tour 83) : Instagram peut s'arrêter 90 jours après la liaison, parfois sans
 * erreur. Prévenu deux semaines avant, puis le jour même.
 */
import { and, asc, eq, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { encryptionAvailable, open } from "@/lib/auth/secret-box";
import { MetaError, readMetaExpiry, verifyPage, type MetaFetcher } from "@/lib/social/meta";
import { metaRenewal, renewalText, type MetaExpiry } from "@/lib/social/renouvellement";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { notify } from "@/lib/services/core/feedback";
import { connexionInchangee, connexionTenue } from "@/lib/services/core/sync-journal";
import { connectManagers } from "@/lib/services/marketing/google-connection";
import { IC, META_PROVIDER, metaAppConfig } from "@/lib/services/marketing/social-commun";

export const META_REVOKED = "Accès retiré par Facebook : reliez de nouveau Facebook et Instagram.";
const CHECK_HOURS = 24;
/** Accès retiré : relu plus souvent, il peut revenir sans rien faire ici. */
const RETRY_HOURS = 6;
const CHECKS_PER_PASS = 20;

const later = (now: Date, hours: number) => new Date(now.getTime() + hours * 3_600_000);

/** Connexion mise en erreur une seule fois ; reliée de nouveau entre-temps, elle n'est pas touchée. */
export async function markMetaRevoked(
  c: { id: string; organizationId: string; establishmentId: string | null; secretEnc: string | null },
  now: Date,
  dbx: DB,
): Promise<boolean> {
  return dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(IC)
      .set({ status: "error", lastError: META_REVOKED, nextSyncAt: later(now, RETRY_HOURS) })
      .where(and(connexionInchangee(c), ne(IC.status, "error")))
      .returning({ id: IC.id });
    if (!done) return false;
    const [est] = c.establishmentId
      ? await tx
          .select({ name: schema.establishments.name })
          .from(schema.establishments)
          .where(eq(schema.establishments.id, c.establishmentId))
      : [];
    await notify(tx, c.organizationId, await connectManagers(tx, c.organizationId), {
      kind: "social_echec",
      establishmentId: c.establishmentId,
      title: "Instagram / Facebook : accès retiré",
      body: `${est ? `${est.name} : ` : ""}plus rien ne se publie. Les publications prévues attendent un jour, puis ne partent plus. Reliez de nouveau la page.`,
      href: `/administration/connexions${c.establishmentId ? `?e=${c.establishmentId}` : ""}`,
    });
    await writeAudit(tx, {
      organizationId: c.organizationId,
      userId: null,
      action: "social.meta_revoked",
      entityType: "integration",
      entityId: c.establishmentId ?? c.id,
      after: { status: "error" },
    });
    return true;
  });
}

/** Clé de chiffrement changée ou accès abîmé : plus rien ne peut partir tant que la page n'est pas reliée de nouveau. */
export async function markMetaUnreadable(c: typeof IC.$inferSelect, dbx: DB): Promise<void> {
  await dbx
    .update(IC)
    .set({
      status: "error",
      lastError: "Accès Meta illisible sur le serveur : reliez de nouveau Facebook et Instagram.",
    })
    .where(connexionInchangee(c));
}

/** Un envoi a été refusé pour l'accès : relu aussitôt, pour ne pas couper la connexion sur un seul refus. */
export async function confirmMetaRevoked(
  organizationId: string,
  establishmentId: string,
  now: Date,
  dbx: DB,
  fetcher?: MetaFetcher,
): Promise<boolean> {
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.establishmentId, establishmentId),
        eq(IC.provider, META_PROVIDER),
        eq(IC.status, "connected"),
        isNotNull(IC.secretEnc),
      ),
    );
  if (!c) return false;
  try {
    await verifyPage(open(c.secretEnc!), (c.publicConfig as { pageId: string }).pageId, fetcher);
    return false;
  } catch (e) {
    return e instanceof MetaError && e.revoked ? markMetaRevoked(c, now, dbx) : false;
  }
}

type PageRead = Awaited<ReturnType<typeof verifyPage>>;
type PageConfig = {
  pageId: string;
  pageName?: string | null;
  igUserId?: string | null;
  igUsername?: string | null;
  expiry?: MetaExpiry | null;
  renewalTold?: "bientot" | "termine" | null;
};

/** Enregistre ce que la page dit aujourd'hui ; compte Instagram remplacé ou détaché : la direction est prévenue. */
async function followPage(c: typeof IC.$inferSelect, read: PageRead, dbx: DB): Promise<boolean> {
  return dbx.transaction(async (tx) => {
    // Relue sous verrou : une nouvelle liaison faite pendant l'appel a le dernier mot.
    const held = await connexionTenue(tx, c);
    const cfg = held?.publicConfig as PageConfig | null | undefined;
    if (!held || !cfg || cfg.pageId !== (c.publicConfig as PageConfig).pageId) return false;
    const next = { pageName: read.pageName, igUserId: read.igUserId, igUsername: read.igUsername };
    const old = { pageName: cfg.pageName ?? null, igUserId: cfg.igUserId ?? null, igUsername: cfg.igUsername ?? null };
    if (old.pageName === next.pageName && old.igUserId === next.igUserId && old.igUsername === next.igUsername)
      return false;
    await tx
      .update(IC)
      .set({ publicConfig: { ...cfg, ...next } })
      .where(eq(IC.id, held.id));
    await writeAudit(tx, {
      organizationId: c.organizationId,
      userId: null,
      action: "social.meta_changed",
      entityType: "integration",
      entityId: c.establishmentId!,
      before: old,
      after: next,
    });
    if (!old.igUserId || old.igUserId === next.igUserId) return true;
    const [est] = await tx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, c.establishmentId!));
    const account = (name: string | null) => (name ? `@${name}` : "un autre compte");
    await notify(tx, c.organizationId, await connectManagers(tx, c.organizationId), {
      kind: "social_echec",
      establishmentId: c.establishmentId,
      title: next.igUserId ? "Instagram : le compte a changé" : "Instagram n'est plus rattaché à la page Facebook",
      body: `${est ? `${est.name} : ` : ""}${
        next.igUserId
          ? `les publications partent maintenant sur ${account(next.igUsername)}, rattaché à la page Facebook « ${next.pageName} ».`
          : `plus rien ne se publie sur Instagram. Rattachez le compte dans Facebook (page › Paramètres › Comptes liés) : ALTAIR le retrouvera seul.`
      }`,
      href: `/administration/connexions?instagram=${next.igUserId ? "change" : "detache"}&e=${c.establishmentId}`,
    });
    return true;
  });
}

/** Garde la date de fin de l'accès et prévient une fois à chaque étape : bientôt, puis terminé. */
async function followExpiry(c: typeof IC.$inferSelect, expiry: MetaExpiry, now: Date, dbx: DB): Promise<void> {
  await dbx.transaction(async (tx) => {
    const held = await connexionTenue(tx, c);
    const cfg = held?.publicConfig as PageConfig | null | undefined;
    if (!held || !cfg) return;
    const due = metaRenewal(expiry, !!cfg.igUserId, now);
    const told = due ? (due.expired ? "termine" : "bientot") : null;
    const same = cfg.expiry?.all === expiry.all && cfg.expiry?.instagram === expiry.instagram;
    if (same && (cfg.renewalTold ?? null) === told) return;
    await tx
      .update(IC)
      .set({ publicConfig: { ...cfg, expiry, renewalTold: told } })
      .where(eq(IC.id, held.id));
    if (!due || (cfg.renewalTold ?? null) === told) return;
    const [est] = await tx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, c.establishmentId!));
    await notify(tx, c.organizationId, await connectManagers(tx, c.organizationId), {
      kind: "social_echec",
      establishmentId: c.establishmentId,
      title: renewalText(due),
      body: `${est ? `${est.name} : ` : ""}${
        due.expired ? "vos publications peuvent ne plus partir." : "sans cela, vos publications peuvent ne plus partir."
      } Touchez « Relier de nouveau » dans Connexions, une minute suffit.`,
      href: `/administration/connexions?acces=${told}&e=${c.establishmentId}`,
    });
  });
}

/** Relit l'accès des pages reliées, une fois par jour chacune (planificateur). Lecture seule chez Meta. */
export async function checkMetaAccess(now = new Date(), dbx: DB = defaultDb, fetcher?: MetaFetcher) {
  const out = { revoked: 0, restored: 0, changed: 0 };
  if (!encryptionAvailable()) return out;
  const O = schema.organizations;
  const due = and(
    eq(IC.provider, META_PROVIDER),
    isNotNull(IC.secretEnc),
    isNotNull(IC.establishmentId),
    or(eq(IC.status, "connected"), and(eq(IC.status, "error"), eq(IC.lastError, META_REVOKED))),
    or(isNull(IC.nextSyncAt), lte(IC.nextSyncAt, now)),
  );
  const rows = await dbx
    .select({ c: IC })
    .from(IC)
    .innerJoin(O, eq(O.id, IC.organizationId))
    .where(and(due, eq(O.isDemo, false), organisationOuverte(IC.organizationId)))
    .orderBy(sql`${IC.nextSyncAt} ASC NULLS FIRST`, asc(IC.id))
    .limit(CHECKS_PER_PASS);
  const suite = chacun("accès Meta");
  for (const { c } of rows)
    await suite.essayer(
      `connexion ${c.id}`,
      async () => {
        // Prochaine lecture notée avant l'appel : Meta en panne n'est pas rappelé à chaque passe.
        const [mine] = await dbx
          .update(IC)
          .set({ nextSyncAt: later(now, c.status === "error" ? RETRY_HOURS : CHECK_HOURS) })
          .where(and(due, connexionInchangee(c)))
          .returning({ id: IC.id });
        if (!mine) return;
        let token: string;
        try {
          token = open(c.secretEnc!);
        } catch {
          await markMetaUnreadable(c, dbx); // Dit même si personne n'ouvre une page Instagram d'ici là.
          return;
        }
        const cfg = c.publicConfig as PageConfig;
        const app = metaAppConfig();
        let read: PageRead;
        try {
          read = await verifyPage(token, cfg.pageId, fetcher);
          // Instagram absent de la réponse : relu une fois, une réponse incomplète ne détache pas le compte.
          if (cfg.igUserId && !read.igUserId) read = await verifyPage(token, cfg.pageId, fetcher);
        } catch (e) {
          if (!(e instanceof MetaError)) throw e;
          if (e.revoked && c.status === "connected" && (await markMetaRevoked(c, now, dbx))) out.revoked++;
          return;
        }
        const expiry = app.ok ? await readMetaExpiry(app, token, fetcher) : null;
        if (expiry) await followExpiry(c, expiry, now, dbx);
        // Accès terminé : Meta peut ne plus rendre le compte Instagram. Il n'est pas détaché pour autant.
        const hidden = !!cfg.igUserId && !read.igUserId && metaRenewal(expiry ?? cfg.expiry, true, now)?.expired;
        if (!hidden && (await followPage(c, read, dbx))) out.changed++;
        if (c.status !== "error") return;
        const back = await dbx.transaction(async (tx) => {
          const [ligne] = await tx
            .update(IC)
            .set({ status: "connected", lastError: null, lastSyncAt: now, nextSyncAt: later(now, CHECK_HOURS) })
            .where(and(connexionInchangee(c), eq(IC.status, "error"), eq(IC.lastError, META_REVOKED)))
            .returning({ id: IC.id });
          if (!ligne) return false;
          await writeAudit(tx, {
            organizationId: c.organizationId,
            userId: null,
            action: "social.meta_restored",
            entityType: "integration",
            entityId: c.establishmentId!,
            after: { status: "connected" },
          });
          return true;
        });
        if (back) out.restored++;
      },
      c.establishmentId!,
    );
  suite.conclure();
  return out;
}
