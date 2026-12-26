/**
 * Sauvegardes vues depuis l'administration (audit 360° chantier 14, C14-156). `deploy/backup.sh` et `deploy/restore-test.sh`
 * tournent hors de l'application et ne prévenaient que par un service extérieur, facultatif : une sauvegarde arrêtée ne se
 * voyait nulle part. Ils déposent maintenant leur résultat dans le dossier des fichiers, relu ici.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileFolder } from "@/lib/storage/file-store";

export type BackupReport = { ok: boolean; at: Date; bytes: number | null; offsite: boolean | null };
export type BackupReports = { backup: BackupReport | null; restore: BackupReport | null };

/** Une sauvegarde par nuit : au-delà de 27 h, celle de la nuit manque ; au-delà de deux jours, deux manquent. */
const LATE_HOURS = 27;
const DOWN_HOURS = 51;
/** Un test par semaine, le dimanche : au-delà de 8 jours, il n'a pas eu lieu. */
const RESTORE_LATE_DAYS = 8;

/** Relevé illisible ou incomplet : `null`, jamais une date inventée. */
export function parseBackupReport(text: string): BackupReport | null {
  try {
    const j = JSON.parse(text) as { ok?: unknown; at?: unknown; octets?: unknown; distante?: unknown } | null;
    const at = new Date(typeof j?.at === "string" ? j.at : Number.NaN);
    if (typeof j?.ok !== "boolean" || Number.isNaN(at.getTime())) return null;
    return {
      ok: j.ok,
      at,
      bytes: typeof j.octets === "number" && j.octets > 0 ? j.octets : null,
      offsite: typeof j.distante === "boolean" ? j.distante : null,
    };
  } catch {
    return null;
  }
}

/** Les deux relevés du serveur en ligne ; `null` ailleurs (aucune sauvegarde n'y tourne). */
export async function readBackupReports(env: Record<string, string | undefined>): Promise<BackupReports | null> {
  const dir = fileFolder(env);
  if (env.ALTAIR_ENV !== "production" || !dir) return null;
  const read = (name: string) =>
    readFile(path.join(/* turbopackIgnore: true */ dir, name), "utf8").then(parseBackupReport, () => null);
  const [backup, restore] = await Promise.all([read("etat-sauvegarde.json"), read("etat-restauration.json")]);
  return { backup, restore };
}

const when = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const size = (bytes: number) =>
  bytes < 1024 ** 3
    ? `${Math.max(1, Math.round(bytes / 1024 ** 2))} Mo`
    : `${(bytes / 1024 ** 3).toFixed(1).replace(".", ",")} Go`;

export function backupCheck({ backup, restore }: BackupReports, now: Date) {
  const base = { code: "sauvegarde", label: "Sauvegardes" };
  const age = (r: BackupReport) => (now.getTime() - r.at.getTime()) / 3_600_000;
  const parts: string[] = [];
  let status: "ok" | "attention" | "panne" | "inconnu" = backup ? "ok" : "inconnu";
  const text: string[] = [];
  if (!backup) text.push("Sauvegarde de la nuit : pas encore relevée (chaque nuit à 3 h).");
  else if (!backup.ok) {
    status = "panne";
    parts.push("sauvegarde de la nuit en échec");
    text.push(`Sauvegarde en échec le ${when(backup.at)}.`);
  } else {
    const late = age(backup) > LATE_HOURS;
    if (late) {
      status = age(backup) > DOWN_HOURS ? "panne" : "attention";
      parts.push("sauvegarde de la nuit absente");
    }
    text.push(
      `${late ? "Aucune depuis celle du" : "Dernière le"} ${when(backup.at)}${backup.bytes ? ` (${size(backup.bytes)})` : ""}${
        backup.offsite === null ? "" : backup.offsite ? ", copiée hors du serveur" : ", gardée sur ce serveur seulement"
      }.`,
    );
  }
  if (!restore) text.push("Test de restauration : pas encore relevé (chaque dimanche).");
  else if (!restore.ok) {
    status = "panne";
    parts.push("test de restauration en échec");
    text.push(`Test de restauration en échec le ${when(restore.at)}.`);
  } else {
    const late = age(restore) > RESTORE_LATE_DAYS * 24;
    if (late) {
      if (status !== "panne") status = "attention";
      parts.push("test de restauration en retard");
    }
    text.push(`${late ? "Aucun test de restauration depuis le" : "Restauration testée le"} ${when(restore.at)}.`);
  }
  return { ...base, status, detail: text.join(" "), parts };
}
