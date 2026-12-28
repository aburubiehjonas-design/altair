/**
 * Google pour la Réputation (v0.132, ADR-142) : éléments internes partagés par la synchronisation des avis et la publication
 * automatique. Sans contrôle de droits : réservé aux services qui ont déjà vérifié la permission et le périmètre.
 *
 * - Accès : la connexion « compte Google » de l'organisation (google_account, google-account.ts), seule connexion Google d'ALTAIR ;
 *   jetons chiffrés (secret-box), jeton d'accès rafraîchi et re-chiffré au besoin par `googleAccountAccessToken`.
 *   `publicConfig` = { connectedBy, account, scopes, businessProfile, connectedAt, offline }.
 * - Fiche suivie par établissement : ligne `google_business` avec établissement (aucun secret),
 *   `publicConfig` = { accountName, locationName, title, address, lastSync }.
 */
import type { GoogleInsights } from "@/lib/google/insights";
import { and, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, memberSubject } from "@/lib/auth/permissions";
import { GoogleError, defaultFetcher, type GoogleFetcher } from "@/lib/google/business";
import {
  GOOGLE_ACCOUNT_PROVIDER,
  GoogleAccountError,
  googleAccountAccessToken,
  googleOAuthConfig,
  type HttpFetcher,
} from "@/lib/services/account/google-account";
import { GOOGLE_LISTING_PROVIDER, type Tx } from "@/lib/services/marketing/google-review-cleanup";
import { notify } from "@/lib/services/core/feedback";
import { writeAudit } from "@/lib/services/core/audit";

export const GOOGLE_PROVIDER = GOOGLE_LISTING_PROVIDER;
export type { Tx };
const C = schema.integrationConnections;

export interface GoogleOrgConfig {
  connectedBy?: string | null;
  connectedAt?: string | null;
  account?: string | null;
  scopes?: string[] | null;
  businessProfile?: boolean;
}
export interface GoogleSyncResult {
  added: number;
  updated: number;
  linked: number;
  scheduled: number;
  blocked: number;
  errors: number;
  truncated: boolean;
}
export interface GoogleEstConfig {
  accountName?: string | null;
  locationName?: string | null;
  title?: string | null;
  address?: string | null;
  lastSync?: GoogleSyncResult | null;
  /** Note moyenne exacte et nombre d'avis chez Google, relevés à chaque synchronisation (v0.293). */
  rating?: { average: number; total: number; at: string } | null;
  /** Chiffres de la fiche (API Performance et Information), relevés au plus toutes les 12 heures (v0.293). */
  insights?: GoogleInsights | null;
  insightsError?: string | null;
  /** Fiche modifiée depuis ALTAIR : infos et chiffres à relire dès la prochaine lecture, sans attendre 12 heures. */
  insightsRefresh?: boolean;
  /** Reprise des avis plus anciens que les 1 000 premiers : jeton de page Google où la prochaine lecture reprend (v0.303). */
  /** Lien « laisser un avis » donné par Google au choix de la fiche (v0.303) ; relu ensuite avec la fiche (insights.info). */
  reviewUri?: string | null;
  backfillToken?: string | null;
  /** Vrai quand tous les avis anciens ont été lus (ou la reprise arrêtée sur erreur). */
  backfillDone?: boolean;
  backfillError?: string | null;
  backfillFailures?: number;
  /** Dernière fois que l'import des anciens avis s'est terminé ou arrêté : il est revérifié ensuite de temps en temps. */
  backfillCheckedAt?: string | null;
  /** Fiche refusée par Google : personnes prévenues à cette date (une seule fois, effacé à la première lecture réussie). */
  accessAlertAt?: string | null;
  /** Fiche refusée : dernière recherche de la même fiche sous un autre compte Google (au plus une par heure). */
  moveCheckedAt?: string | null;
}

/** Application Google d'ALTAIR déclarée sur le serveur (identifiants, adresse publique, chiffrement). */
export const googleConfigured = (env: NodeJS.ProcessEnv = process.env) => googleOAuthConfig(env).ok;

/** Connexion « compte Google » de l'organisation (ou null). */
export async function orgConnection(organizationId: string, dbx: DB | Tx = defaultDb) {
  const [c] = await dbx
    .select()
    .from(C)
    .where(
      and(eq(C.organizationId, organizationId), eq(C.provider, GOOGLE_ACCOUNT_PROVIDER), isNull(C.establishmentId)),
    );
  return c ?? null;
}

export async function establishmentConnection(
  organizationId: string,
  establishmentId: string,
  dbx: DB | Tx = defaultDb,
) {
  const [c] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, organizationId),
        eq(C.provider, GOOGLE_PROVIDER),
        eq(C.establishmentId, establishmentId),
      ),
    );
  return c ?? null;
}

export async function establishmentConnections(organizationId: string, dbx: DB | Tx = defaultDb) {
  return dbx
    .select()
    .from(C)
    .where(and(eq(C.organizationId, organizationId), eq(C.provider, GOOGLE_PROVIDER), isNotNull(C.establishmentId)));
}

/** Droit « gérer vos fiches d'établissement » accordé sur l'écran de Google. */
export const hasBusinessScope = (c: { publicConfig: unknown } | null) =>
  ((c?.publicConfig ?? {}) as GoogleOrgConfig).businessProfile === true;
/** Connexion utilisable pour les avis : jetons présents, statut « connecté », droit sur les fiches accordé. */
export const isConnected = (c: { secretEnc: string | null; status: string; publicConfig: unknown } | null) =>
  !!c?.secretEnc && c.status === "connected" && hasBusinessScope(c);
export const locationOf = (c: { publicConfig: unknown; status: string } | null) =>
  c && c.status !== "disabled" ? (((c.publicConfig ?? {}) as GoogleEstConfig).locationName ?? null) : null;

/** Transport Google (simulé dans les tests) présenté au format attendu par google-account.ts. */
function asHttpFetcher(f: GoogleFetcher): HttpFetcher {
  return async (url, init) => {
    const r = await f(url, {
      method: (init?.method ?? "GET") as "GET" | "POST" | "PUT",
      headers: init?.headers ?? {},
      body: init?.body,
    });
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => JSON.parse(await r.text()) as unknown,
    };
  };
}

export const REVOKED_MESSAGE = "Accès Google retiré : reliez à nouveau le compte Google (Réglages › Connexions).";

/**
 * Jeton d'accès de l'organisation (rafraîchi et enregistré chiffré au besoin, google-account.ts). Accès retiré chez Google
 * (`invalid_grant`) : connexion en erreur « reliez à nouveau » et propriétaires et administrateurs prévenus une seule fois.
 */
export async function accessToken(
  organizationId: string,
  dbx: DB,
  f: GoogleFetcher | undefined,
  now = new Date(),
): Promise<string> {
  const c = await orgConnection(organizationId, dbx);
  if (!c?.secretEnc || c.status === "disabled")
    throw new GoogleError("Compte Google non relié pour cette organisation.");
  if (!hasBusinessScope(c))
    throw new GoogleError(
      "Le compte Google relié n'a pas accordé la gestion des fiches d'établissement : reliez-le à nouveau en l'acceptant.",
    );
  try {
    return await googleAccountAccessToken(organizationId, dbx, asHttpFetcher(f ?? defaultFetcher()), now);
  } catch (e) {
    if (e instanceof GoogleAccountError) {
      if (e.code === "revoked") await markRevoked(organizationId, c, dbx);
      throw new GoogleError(e.message, null, e.code === "retryable", e.code === "revoked" ? "revoked" : null);
    }
    throw e;
  }
}

async function markRevoked(organizationId: string, c: typeof C.$inferSelect, dbx: DB) {
  await dbx.transaction(async (tx) => {
    // Une seule fois, et seulement pour l'accès refusé : un compte relié à nouveau entre-temps n'est jamais remis en erreur.
    const [done] = await tx
      .update(C)
      .set({ status: "error", lastError: REVOKED_MESSAGE })
      .where(
        and(
          eq(C.id, c.id),
          eq(C.organizationId, organizationId),
          eq(C.secretEnc, c.secretEnc!),
          or(ne(C.status, "error"), sql`${C.lastError} IS DISTINCT FROM ${REVOKED_MESSAGE}`),
        ),
      )
      .returning({ id: C.id });
    if (!done) return;
    await notify(tx, organizationId, await connectManagers(tx, organizationId), {
      kind: "avis_alerte",
      title: "Google : accès retiré",
      body: "Les avis ne sont plus lus, vos réponses et vos actualités ne partent plus. Reliez à nouveau le compte Google.",
      href: "/administration/connexions",
    });
    await writeAudit(tx, {
      organizationId,
      userId: null,
      action: "google.revoked",
      entityType: "integration",
      entityId: c.id,
      after: { status: "error" },
    });
  });
}

/** Propriétaires et administrateurs actifs (droit connect.manage). */
export async function connectManagers(dbx: DB | Tx, organizationId: string) {
  const rows = await dbx
    .select({
      id: schema.memberships.userId,
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
      disabled: schema.users.disabledAt,
    })
    .from(schema.memberships)
    .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
    .where(eq(schema.memberships.organizationId, organizationId));
  return rows.filter((r) => !r.disabled && hasPermission(memberSubject(r), "connect.manage")).map((r) => r.id);
}

/** Google a fait le geste, ALTAIR n'a pas pu l'écrire. */
export class NonNoteError extends GoogleError {}
const NON_NOTE =
  "Google a bien fait la modification, mais ALTAIR n'a pas pu la noter. Regardez votre fiche Google avant de recommencer.";

/**
 * Note dans ALTAIR ce que Google vient de faire. Une panne passagère de la base à ce moment perdait la trace du geste et
 * affichait « rien n'a été modifié » : une photo déjà en ligne était renvoyée en double (C21-267). Un second essai, puis la vérité.
 */
export async function noterApresGoogle(
  dbx: DB,
  ecrire: Parameters<DB["transaction"]>[0],
  Erreur: new (message: string) => Error = NonNoteError,
) {
  try {
    await dbx.transaction(ecrire);
  } catch (premiere) {
    console.error("[google] geste fait, pas noté : nouvel essai", premiere);
    await new Promise((r) => setTimeout(r, 300));
    await dbx.transaction(ecrire).catch((e) => {
      console.error("[google] geste fait, pas noté", e);
      throw new Erreur(NON_NOTE);
    });
  }
}

/** Message d'erreur sûr (tronqué, jamais de jeton). */
export const safeError = (e: unknown) =>
  (e instanceof GoogleError ? e.message : "Erreur technique pendant l'échange avec Google.").slice(0, 300);

/** Lien « laisser un avis » de la fiche Google reliée (le plus récent connu), ou null (v0.303). */
export const googleReviewUri = (c: { publicConfig: unknown; status: string } | null) => {
  if (!c || c.status === "disabled") return null;
  const cfg = (c.publicConfig ?? {}) as GoogleEstConfig;
  return cfg.insights?.info?.reviewUri ?? cfg.reviewUri ?? null;
};
