/**
 * Compte technique des tablettes et téléphones HACCP (v0.193, ouverture directe v0.195) : chaque appareil HACCP appairé
 * signe ses enregistrements avec son propre compte (« Tablette HACCP · Cuisine »), sans mot de passe utilisable et
 * désactivé pour la connexion. Aucun code ni salarié n'est demandé sur l'appareil (demande du porteur, 05/12/2026).
 *
 * La table `haccp_access_codes` (code d'établissement, v0.193) n'est plus utilisée depuis la v0.195 (ADR-209).
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hashPassword } from "./auth";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export async function ensureDeviceUser(device: { id: string; name: string; organizationId: string; serviceUserId: string | null; label?: string }, dbx: DB | Tx = defaultDb): Promise<string> {
  const displayName = device.label ?? `Tablette HACCP · ${device.name}`;
  if (device.serviceUserId) {
    await dbx.update(schema.users).set({ displayName }).where(eq(schema.users.id, device.serviceUserId));
    return device.serviceUserId;
  }
  const [u] = await dbx.insert(schema.users).values({
    email: `appareil-${device.id}@tablettes.altair.invalid`, displayName, passwordHash: await hashPassword(randomBytes(32).toString("base64url")),
    disabledAt: new Date(), createdByOrganizationId: device.organizationId,
  }).returning({ id: schema.users.id });
  await dbx.update(schema.tabletDevices).set({ serviceUserId: u!.id }).where(eq(schema.tabletDevices.id, device.id));
  return u!.id;
}
