/**
 * Schéma de la base, commun : Énumérations PostgreSQL partagées par plusieurs domaines.
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { pgEnum } from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("member_role", [
  "owner",
  "admin",
  "director",
  "manager",
  "accountant",
  "chef",
  "staff",
  "cuisine",
  "viewer",
  "rh",
  "controller",
  "purchasing",
  "module",
]);

export const dataStatusEnum = pgEnum("data_status", [
  "real_validated",
  "real_unvalidated",
  "provisional",
  "estimated",
  "forecast",
  "missing",
]);

export const importStatusEnum = pgEnum("import_status", ["completed", "rejected", "reverted"]);

export const connectionStatusEnum = pgEnum("connection_status", [
  "not_configured",
  "pending_verification",
  "connected",
  "error",
  "disabled",
]);

/** Réglage d'un niveau de publication automatique : activé, délai avant publication (heures). */
/** Délai en minutes depuis la v0.303 (avant : `delayHours`, relu et converti par `levelsOf`). */
export type AutopublishLevel = { enabled: boolean; delayMinutes: number };
