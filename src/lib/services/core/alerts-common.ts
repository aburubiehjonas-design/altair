import { D } from "@/lib/finance";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { type DB } from "@/lib/db/pool";
import { listEstablishments } from "@/lib/services/account/structure";

export const CREDIT_WAIT_ALERT_DAYS = 7;

export type AlertKind =
  | "equipe"
  | "haccp"
  | "tache"
  | "maintenance"
  | "prix"
  | "stock"
  | "commande"
  | "reception"
  | "avoir"
  | "marge"
  | "fiche"
  | "document"
  | "document_preavis"
  | "idee"
  | "avis"
  | "masse_salariale"
  | "surstock"
  | "conformite_rh"
  | "peremption"
  | "ecart_fournisseur"
  | "tresorerie"
  | "registre"
  | "echeance";
export interface AlertItem {
  kind: AlertKind;
  severity: "danger" | "warning";
  title: string;
  detail: string;
  href: string;
  date: string | null;
}

export const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
export const frDay = (iso: string) => iso.split("-").reverse().join("/");
export const pct = (d: D) => `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;

/** Contexte commun des familles d'alertes : lu une fois par listAlerts et passé à chaque famille (ARC-03, v0.621). */
export interface AlertScope {
  ctx: AccessContext;
  establishmentIds: string[];
  today: string;
  dbx: DB;
  can: (p: Parameters<typeof hasPermission>[1]) => boolean;
  estList: () => ReturnType<typeof listEstablishments>;
}
