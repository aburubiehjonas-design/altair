/**
 * Identifiants URSSAF de chaque société inscrite (v0.571, choix du porteur le 18/12/2026 : « Mot de passe gardé chiffré ») :
 * ALTAIR n'a pas de société qui déclare pour les autres ; chaque employeur relie son propre espace urssaf.fr (SIRET, nom,
 * prénom, mot de passe de l'abonné) dans Équipe › Employeur. Le mot de passe est chiffré (secret-box) dans
 * integration_connections et n'est jamais renvoyé à l'écran ni écrit dans le journal. Mode « essai » par défaut :
 * l'URSSAF contrôle la DPAE sans l'enregistrer, jusqu'à ce que la société passe elle-même en « réel ».
 *
 * Concentrateur (abonné créé par l'URSSAF le 22/12/2026) : quand les identifiants d'ALTAIR sont posés sur le serveur
 * (DPAE_URSSAF_*), un restaurant peut AUTORISER ALTAIR à transmettre ses DPAE sans confier de mot de passe. L'autorisation
 * (qui, quand, quel SIRET, quel texte) est gardée dans integration_connections, retirable à tout moment. Sans elle, le compte
 * d'ALTAIR n'envoie jamais rien pour un restaurant. Le restaurant reste le déclarant.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open as openSecret, seal } from "@/lib/auth/secret-box";
import {
  dpaeCredentials,
  dpaeTransportStatus,
  DpaeApiError,
  authenticate,
  type DpaeCredentials,
  type DpaeTransportStatus,
} from "@/lib/integrations/dpae";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isValidSiret } from "@/lib/structure/identifiers";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export const DPAE_PROVIDER = "urssaf_dpae";
export const DPAE_MANDATE_PROVIDER = "urssaf_dpae_mandat";
/** À changer avec le texte affiché dans DpaeLoginCard : l'autorisation enregistrée dit quel texte a été accepté. */
export const DPAE_MANDATE_VERSION = "2026-12-22";
export class DpaeLoginError extends DomainError {}

export type DpaeMode = "essai" | "reel";
export type DpaeVia = "societe" | "concentrateur";
export interface DpaeMandateView {
  /** Le compte concentrateur d'ALTAIR est posé sur le serveur : l'autorisation peut être proposée. */
  available: boolean;
  /** Tant que le serveur est en essai, aucune DPAE du concentrateur n'est réelle, quel que soit le choix du restaurant. */
  serverTest: boolean;
  active: boolean;
  siret: string | null;
  /** Le SIRET du restaurant n'est plus celui de l'autorisation : elle est à redonner (C07-111). */
  outdated: boolean;
  nom: string | null;
  prenom: string | null;
  mode: DpaeMode;
  acceptedAt: Date | null;
}
export interface DpaeLoginView {
  configured: boolean;
  siret: string | null;
  nom: string | null;
  prenom: string | null;
  mode: DpaeMode;
  updatedAt: Date | null;
}

const IC = schema.integrationConnections;

/** Relit la ligne en la tenant jusqu'à la fin de la transaction. */
async function tenue(tx: Parameters<Parameters<DB["transaction"]>[0]>[0], organizationId: string, id?: string) {
  if (!id) return null;
  const [r] = await tx
    .select()
    .from(IC)
    .where(and(eq(IC.id, id), eq(IC.organizationId, organizationId)))
    .for("update");
  return r ?? null;
}

async function row(dbx: DB, organizationId: string, establishmentId: string, provider = DPAE_PROVIDER) {
  const [r] = await dbx
    .select()
    .from(IC)
    .where(
      and(eq(IC.organizationId, organizationId), eq(IC.provider, provider), eq(IC.establishmentId, establishmentId)),
    );
  return r ?? null;
}

type Cfg = { siret?: string; nom?: string; prenom?: string; mode?: DpaeMode; updatedAt?: string };
const cfgOf = (r: { publicConfig: unknown } | null): Cfg => (r?.publicConfig ?? {}) as Cfg;

/** Ce que l'écran peut montrer : jamais le mot de passe. */
export async function getDpaeLogin(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<DpaeLoginView> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = await row(dbx, ctx.organizationId, establishmentId);
  const c = cfgOf(r);
  return {
    configured: !!r?.secretEnc,
    siret: c.siret ?? null,
    nom: c.nom ?? null,
    prenom: c.prenom ?? null,
    mode: c.mode === "reel" ? "reel" : "essai",
    updatedAt: c.updatedAt ? new Date(c.updatedAt) : null,
  };
}

const inputSchema = z.object({
  siret: z
    .string()
    .transform((s) => s.replace(/\s/g, ""))
    .pipe(z.string().regex(/^\d{14}$/, "SIRET : 14 chiffres."))
    .refine(
      (v) => isValidSiret(v),
      "SIRET invalide : la clé de contrôle ne correspond pas (vérifiez une faute de frappe).",
    ),
  nom: z.string().trim().min(1, "Nom de l'abonné urssaf.fr obligatoire.").max(80),
  prenom: z.string().trim().min(1, "Prénom de l'abonné urssaf.fr obligatoire.").max(80),
  password: z.string().max(200).optional(),
  mode: z.enum(["essai", "reel"]),
});

/** Enregistre les identifiants ; un mot de passe laissé vide garde celui déjà enregistré. */
export const saveDpaeLogin = recommenceSiDoublon(saveDpaeLoginUneFois);
async function saveDpaeLoginUneFois(
  ctx: AccessContext,
  establishmentId: string,
  input: { siret: string; nom: string; prenom: string; password?: string; mode: string },
  dbx: DB = defaultDb,
): Promise<DpaeLoginView> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const v = inputSchema.parse(input);
  const existing = await row(dbx, ctx.organizationId, establishmentId);
  const password = v.password ?? "";
  if (!password && !existing?.secretEnc) throw new DpaeLoginError("Mot de passe de l'espace urssaf.fr obligatoire.");
  if (password && !encryptionAvailable())
    throw new DpaeLoginError(
      "Rien n'a été enregistré : la protection des mots de passe est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  const before = cfgOf(existing);
  const publicConfig: Cfg = {
    siret: v.siret,
    nom: v.nom,
    prenom: v.prenom,
    mode: v.mode,
    updatedAt: new Date().toISOString(),
  };
  const secretEnc = password ? seal(password) : existing!.secretEnc;
  await dbx.transaction(async (tx) => {
    // Relu une fois tenu (C12-390) : un collègue a pu retirer l'accès ou changer le mot de passe, l'ancien ne revient pas.
    const enPlace = await tenue(tx, ctx.organizationId, existing?.id);
    if (!password && enPlace?.secretEnc !== existing!.secretEnc)
      throw new DpaeLoginError(
        "Quelqu'un vient de changer ou de retirer cet accès : rechargez la page, puis recommencez.",
        { code: "conflit" },
      );
    if (enPlace)
      await tx
        .update(IC)
        .set({ publicConfig, secretEnc, status: "connected", lastError: null })
        .where(and(eq(IC.id, enPlace.id), eq(IC.organizationId, ctx.organizationId)));
    else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId,
        provider: DPAE_PROVIDER,
        status: "connected",
        publicConfig,
        secretEnc,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dpae.login.save",
      entityType: "establishment",
      entityId: establishmentId,
      // Jamais le mot de passe : seulement s'il a changé.
      before: existing ? { siret: before.siret, nom: before.nom, prenom: before.prenom, mode: before.mode } : null,
      after: { siret: v.siret, nom: v.nom, prenom: v.prenom, mode: v.mode, passwordChanged: !!password },
    });
  });
  return getDpaeLogin(ctx, establishmentId, dbx);
}

export async function deleteDpaeLogin(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const existing = await row(dbx, ctx.organizationId, establishmentId);
  if (!existing) return;
  await dbx.transaction(async (tx) => {
    await tx.delete(IC).where(and(eq(IC.id, existing.id), eq(IC.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dpae.login.delete",
      entityType: "establishment",
      entityId: establishmentId,
      before: { siret: cfgOf(existing).siret, mode: cfgOf(existing).mode },
      after: null,
    });
  });
}

type MandateCfg = {
  siret?: string;
  nom?: string;
  prenom?: string;
  mode?: DpaeMode;
  acceptedAt?: string;
  acceptedBy?: string;
  version?: string;
  revokedAt?: string | null;
};
const mandateOf = (r: { publicConfig: unknown } | null): MandateCfg => (r?.publicConfig ?? {}) as MandateCfg;

/** Autorisation donnée à ALTAIR de transmettre les DPAE de l'établissement. */
export async function getDpaeMandate(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<DpaeMandateView> {
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const m = mandateOf(await row(dbx, ctx.organizationId, establishmentId, DPAE_MANDATE_PROVIDER));
  const transport = dpaeTransportStatus(env);
  const active = !!m.acceptedAt && !m.revokedAt;
  return {
    available: transport.mode === "api",
    serverTest: transport.mode !== "api" || transport.test,
    active,
    siret: m.siret ?? null,
    outdated: active && mandatPerime(m.siret, est.siret),
    nom: m.nom ?? null,
    prenom: m.prenom ?? null,
    mode: m.mode === "reel" ? "reel" : "essai",
    acceptedAt: m.acceptedAt ? new Date(m.acceptedAt) : null,
  };
}

/** Phrase unique de l'envoi, de l'essai de connexion et de la page Réglages. */
export const MANDAT_A_REDONNER =
  "Le SIRET de l'établissement a changé depuis votre autorisation : autorisez à nouveau ALTAIR dans les mentions employeur.";
/** L'autorisation donnée à ALTAIR vaut pour un SIRET précis : s'il a changé depuis, la société doit la redonner. */
export const mandatPerime = (mandat: string | null | undefined, siret: string | null | undefined): boolean =>
  !!mandat && mandat !== (siret ?? "").replace(/\s/g, "");

const mandateSchema = z.object({
  nom: z
    .string()
    .trim()
    .min(1, "Nom du déclarant obligatoire.")
    .max(80)
    .regex(/^[^;]*$/, "Nom invalide."),
  prenom: z
    .string()
    .trim()
    .min(1, "Prénom du déclarant obligatoire.")
    .max(80)
    .regex(/^[^;]*$/, "Prénom invalide."),
  mode: z.enum(["essai", "reel"]),
});

/** Le restaurant autorise ALTAIR (case cochée obligatoire) : le SIRET est celui de l'établissement, jamais un SIRET saisi. */
export const acceptDpaeMandate = recommenceSiDoublon(acceptDpaeMandateUneFois);
async function acceptDpaeMandateUneFois(
  ctx: AccessContext,
  establishmentId: string,
  input: { nom: string; prenom: string; mode: string; accepted: boolean },
  dbx: DB = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<DpaeMandateView> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!dpaeCredentials(env)) throw new DpaeLoginError("L'envoi par ALTAIR n'est pas encore ouvert sur ce serveur.");
  if (!input.accepted) throw new DpaeLoginError("Cochez l'autorisation pour qu'ALTAIR transmette vos DPAE.");
  const v = mandateSchema.parse(input);
  const E = schema.establishments;
  const [est] = await dbx
    .select({ siret: E.siret })
    .from(E)
    .where(and(eq(E.id, establishmentId), eq(E.organizationId, ctx.organizationId)));
  const siret = est?.siret?.replace(/\s/g, "") ?? "";
  if (!/^\d{14}$/.test(siret))
    throw new DpaeLoginError(
      "Renseignez d'abord le SIRET de l'établissement (14 chiffres) dans les mentions employeur.",
    );
  const existing = await row(dbx, ctx.organizationId, establishmentId, DPAE_MANDATE_PROVIDER);
  const before = mandateOf(existing);
  const publicConfig: MandateCfg = {
    siret,
    nom: v.nom,
    prenom: v.prenom,
    mode: v.mode,
    acceptedAt: new Date().toISOString(),
    acceptedBy: ctx.userId,
    version: DPAE_MANDATE_VERSION,
    revokedAt: null,
  };
  await dbx.transaction(async (tx) => {
    if (existing)
      await tx
        .update(IC)
        .set({ publicConfig, status: "connected", lastError: null })
        .where(and(eq(IC.id, existing.id), eq(IC.organizationId, ctx.organizationId)));
    else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId,
        provider: DPAE_MANDATE_PROVIDER,
        status: "connected",
        publicConfig,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dpae.mandate.accept",
      entityType: "establishment",
      entityId: establishmentId,
      before: existing ? { siret: before.siret, mode: before.mode, revokedAt: before.revokedAt ?? null } : null,
      after: { siret, nom: v.nom, prenom: v.prenom, mode: v.mode, version: DPAE_MANDATE_VERSION },
    });
  });
  return getDpaeMandate(ctx, establishmentId, dbx, env);
}

/** Retrait : plus aucun envoi. La trace reste, pour lire l'accusé d'une DPAE déjà partie. */
export async function revokeDpaeMandate(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const existing = await row(dbx, ctx.organizationId, establishmentId, DPAE_MANDATE_PROVIDER);
  if (!existing || mandateOf(existing).revokedAt) return;
  const revokedAt = new Date().toISOString();
  await dbx.transaction(async (tx) => {
    // Autorisation redonnée par un collègue au même instant (C12-391) : c'est elle qui est retirée, sa trace reste.
    const enPlace = await tenue(tx, ctx.organizationId, existing.id);
    const m = mandateOf(enPlace);
    if (!enPlace || m.revokedAt) return;
    await tx
      .update(IC)
      .set({ publicConfig: { ...m, revokedAt }, status: "disabled" })
      .where(and(eq(IC.id, existing.id), eq(IC.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "dpae.mandate.revoke",
      entityType: "establishment",
      entityId: establishmentId,
      before: { siret: m.siret, mode: m.mode },
      after: { revokedAt },
    });
  });
}

/** « Tester la connexion » : authentification seule, aucun fichier déposé, rien de déclaré. */
export async function testDpaeLink(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  fetchFn?: typeof fetch,
): Promise<{ via: DpaeVia }> {
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const { creds, source, transport } = await dpaeLinkFor(ctx.organizationId, establishmentId, dbx);
  if (!creds || !source) throw new DpaeLoginError(transport.reason);
  if (mandatPerime(creds.declarant?.siret, est.siret)) throw new DpaeLoginError(MANDAT_A_REDONNER);
  let error: string | null = null;
  try {
    await authenticate(creds, fetchFn);
  } catch (e) {
    if (!(e instanceof DpaeApiError)) console.error("[dpae] essai de connexion", e);
    error = e instanceof DpaeApiError ? e.message : "L'URSSAF ne répond pas : réessayez dans quelques minutes.";
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "dpae.login.test",
    entityType: "establishment",
    entityId: establishmentId,
    after: { via: source, ok: !error },
  });
  if (error) throw new DpaeLoginError(error);
  return { via: source };
}

const NOT_LINKED =
  "Envoi par l'API de l'URSSAF pas encore relié : renseignez les identifiants de votre espace urssaf.fr dans Réglages › Mes restaurants › Employeur.";
const NOT_AUTHORISED =
  "Pour envoyer la DPAE d'ici, autorisez ALTAIR à la transmettre à l'URSSAF (sans mot de passe) dans Réglages › Mes restaurants › Employeur.";

/**
 * Compte et mode d'envoi pour un établissement employeur : son propre espace urssaf.fr d'abord, sinon le concentrateur ALTAIR
 * s'il l'a autorisé. `receiptOf` : lire l'accusé d'une DPAE déjà partie, avec le compte qui l'a envoyée, même si
 * l'autorisation a été retirée depuis.
 * Lecture interne (aucune permission demandée ici : l'appelant l'a déjà contrôlée), filtrée par organisation.
 */
export async function dpaeLinkFor(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
  env: Record<string, string | undefined> = process.env,
  receiptOf?: DpaeVia,
): Promise<{ transport: DpaeTransportStatus; creds: DpaeCredentials | null; source: DpaeVia | null }> {
  const r = receiptOf === "concentrateur" ? null : await row(dbx, organizationId, establishmentId);
  const c = cfgOf(r);
  if (r?.secretEnc && c.siret && c.nom && c.prenom) {
    let motdepasse: string | null = null;
    try {
      motdepasse = openSecret(r.secretEnc);
    } catch {
      motdepasse = null;
    }
    if (motdepasse) {
      const test = c.mode !== "reel";
      return {
        creds: { siret: c.siret, nom: c.nom, prenom: c.prenom, motdepasse },
        source: "societe",
        transport: {
          mode: "api",
          test,
          reason: test
            ? "Espace urssaf.fr relié en mode ESSAI : la DPAE est contrôlée par l'URSSAF mais aucune embauche n'est enregistrée. Passez en « réel » dans les mentions employeur quand l'essai est concluant."
            : "Espace urssaf.fr relié : la DPAE part directement à l'URSSAF et l'accusé de réception se range seul dans le dossier du salarié.",
        },
      };
    }
    return {
      creds: null,
      source: null,
      transport: {
        mode: "preparation",
        reason: "Mot de passe urssaf.fr illisible sur ce serveur : saisissez-le à nouveau dans les mentions employeur.",
      },
    };
  }
  const none = (reason: string) => ({
    creds: null,
    source: null,
    transport: { mode: "preparation" as const, reason },
  });
  const server = dpaeCredentials(env);
  if (!server || receiptOf === "societe") return none(NOT_LINKED);
  const m = mandateOf(await row(dbx, organizationId, establishmentId, DPAE_MANDATE_PROVIDER));
  if (!m.acceptedAt || !m.siret || !m.nom || !m.prenom || (m.revokedAt && !receiptOf)) return none(NOT_AUTHORISED);
  // Réel seulement si le serveur ET le restaurant l'ont choisi.
  const status = dpaeTransportStatus(env);
  const test = (status.mode === "api" && status.test) || m.mode !== "reel";
  return {
    creds: { ...server, declarant: { siret: m.siret, nom: m.nom, prenom: m.prenom } },
    source: "concentrateur",
    transport: {
      mode: "api",
      test,
      reason: test
        ? "Envoi par ALTAIR en mode ESSAI : la DPAE est contrôlée par l'URSSAF mais aucune embauche n'est enregistrée."
        : "Envoi par ALTAIR : la DPAE part directement à l'URSSAF et l'accusé de réception se range seul dans le dossier du salarié.",
    },
  };
}
