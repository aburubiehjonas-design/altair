/**
 * Schéma de la base, colonnes : Fabriques de colonnes partagées (montant NUMERIC(19,4), created_at, bytea). Non réexportées.
 * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte `organization_id` (isolation RLS).
 */
import { timestamp, numeric, customType, PgJsonb } from "drizzle-orm/pg-core";
import { jsonSur } from "../json-sur";

export const money = (name: string) => numeric(name, { precision: 19, scale: 4 });

export const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Appelé avant chaque écriture d'un fichier en base (garde-fichiers.ts). Partagé par toutes les copies du module (ARC-07). */
type SurFichier = (octets: number) => void;
const SUR_FICHIER = Symbol.for("altair.fichiers.garde");
const partage = globalThis as unknown as Record<symbol, SurFichier | undefined>;
export const surFichierEcrit = (f: SurFichier | undefined) => void (partage[SUR_FICHIER] = f);

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (v) => {
    partage[SUR_FICHIER]?.(v.length);
    return v;
  },
});

/** Toutes les colonnes JSON : un caractère que PostgreSQL refuse n'arrête plus l'enregistrement (C13-229). */
PgJsonb.prototype.mapToDriverValue = jsonSur;
