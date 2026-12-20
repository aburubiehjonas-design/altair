/**
 * Schéma de la base, colonnes : Fabriques de colonnes partagées (montant NUMERIC(19,4), created_at, bytea). Non réexportées.
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { timestamp, numeric, customType } from "drizzle-orm/pg-core";

export const money = (name: string) => numeric(name, { precision: 19, scale: 4 });

export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
