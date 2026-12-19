/**
 * Identifiants URSSAF de chaque société inscrite (v0.571, choix du porteur le 18/12/2026 : « Mot de passe gardé chiffré ») :
 * ALTAIR n'a pas de société qui déclare pour les autres ; chaque employeur relie son propre espace urssaf.fr (SIRET, nom,
 * prénom, mot de passe de l'abonné) dans Équipe › Employeur. Le mot de passe est chiffré (secret-box) dans
 * integration_connections et n'est jamais renvoyé à l'écran ni écrit dans le journal. Mode « essai » par défaut :
 * l'URSSAF contrôle la DPAE sans l'enregistrer, jusqu'à ce que la société passe elle-même en « réel ».
 * Repli : identifiants posés sur le serveur (DPAE_URSSAF_*, v0.565) quand l'établissement n'a rien renseigné.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable, open as openSecret, seal } from "@/lib/auth/secret-box";
import {
  dpaeCredentials,
  dpaeTransportStatus,
  type DpaeCredentials,
  type DpaeTransportStatus,
} from "@/lib/integrations/dpae";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export const DPAE_PROVIDER = "urssaf_dpae";
export class DpaeLoginError extends DomainError {}

export type DpaeMode = "essai" | "reel";
export interface DpaeLoginView {
  configured: boolean;
  siret: string | null;
  nom: string | null;
  prenom: string | null;
  mode: DpaeMode;
  updatedAt: Date | null;
}

const IC = schema.integrationConnections;

async function row(dbx: DB, organizationId: string, establishmentId: string) {
  const [r] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.provider, DPAE_PROVIDER),
        eq(IC.establishmentId, establishmentId),
      ),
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
    .pipe(z.string().regex(/^\d{14}$/, "SIRET : 14 chiffres.")),
  nom: z.string().trim().min(1, "Nom de l'abonné urssaf.fr obligatoire.").max(80),
  prenom: z.string().trim().min(1, "Prénom de l'abonné urssaf.fr obligatoire.").max(80),
  password: z.string().max(200).optional(),
  mode: z.enum(["essai", "reel"]),
});

/** Enregistre les identifiants ; un mot de passe laissé vide garde celui déjà enregistré. */
export async function saveDpaeLogin(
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
    throw new DpaeLoginError("Chiffrement indisponible sur le serveur : rien n'a été enregistré.");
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
    if (existing)
      await tx
        .update(IC)
        .set({ publicConfig, secretEnc, status: "connected", lastError: null })
        .where(and(eq(IC.id, existing.id), eq(IC.organizationId, ctx.organizationId)));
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

const NOT_LINKED =
  "Envoi par l'API de l'URSSAF pas encore relié : renseignez les identifiants de votre espace urssaf.fr dans Administration › établissement › Employeur (ou Équipe › Mentions employeur).";

/**
 * Identifiants et mode d'envoi pour un établissement employeur : ceux de la société d'abord, sinon ceux du serveur.
 * Lecture interne (aucune permission demandée ici : l'appelant l'a déjà contrôlée), filtrée par organisation.
 */
export async function dpaeLinkFor(
  organizationId: string,
  establishmentId: string,
  dbx: DB = defaultDb,
  env: Record<string, string | undefined> = process.env,
): Promise<{ transport: DpaeTransportStatus; creds: DpaeCredentials | null; source: "societe" | "serveur" | null }> {
  const r = await row(dbx, organizationId, establishmentId);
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
  const serverCreds = dpaeCredentials(env);
  if (serverCreds) return { creds: serverCreds, source: "serveur", transport: dpaeTransportStatus(env) };
  return { creds: null, source: null, transport: { mode: "preparation", reason: NOT_LINKED } };
}
