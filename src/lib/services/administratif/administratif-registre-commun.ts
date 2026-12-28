/** Registre de sécurité : tables et petites règles de saisie partagées. */
import { packsOuverts } from "@/lib/services/account/module-packs";
import { z } from "zod";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { isNamedTopic, topicOf } from "@/lib/admin/registers";
import { cleNom } from "@/lib/format/sans-accent";
import { DomainError } from "@/lib/errors";

export class SafetyError extends DomainError {}
export const D = schema.safetyDevices,
  A = schema.accidentRecords,
  R = schema.registerEntries,
  B = schema.businessDocuments,
  I = schema.maintenanceInterventions,
  Q = schema.equipment;
export const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
export const uuid = z.string().uuid();
/** « Zoé  MARTIN » et « martin zoe » : la même personne, le même endroit. */
export const nameKey = (s: string) => (cleNom(s) || s.trim()).split(" ").sort().join(" ");
export const opt = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus.`)
    .nullish()
    .transform((v) => v || null);
export const must = (max: number, label: string) =>
  z.string().trim().min(2, `${label} : à remplir.`).max(max, `${label} : ${max} caractères au plus.`);

export const labelOf = (kind: "controle" | "exercice_incendie", topic: string, title?: string) =>
  (isNamedTopic(topic) && title) || (topicOf(kind, topic)?.label ?? topic);

/** Pack RH ouvert : sans lui, ni absences ni document unique à l'écran. */
export async function hasRh(ctx: AccessContext, dbx: DB): Promise<boolean> {
  return (await packsOuverts(ctx.organizationId, dbx)).includes("rh");
}

export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/* ───────────── PDF ───────────── */

/** Un registre imprimé est complet : la page n'affiche que les dernières lignes, le PDF les donne toutes. */
export const PDF_ROWS = 10_000;
export const NOTE =
  "Registre tenu avec ALTAIR, à faire valider par un professionnel. Ce n'est pas une attestation de conformité.";
