import { formatDiffere } from "@/lib/format/format-differe";
import { z } from "zod";
import { HaccpError } from "@/lib/haccp/errors";
import { OFFLINE_MAX_HOURS } from "@/lib/haccp/offline-suite";

/**
 * H-12 : enregistrement fait sans réseau puis envoyé au retour du réseau (heure de l'appareil).
 * HX-02 (v0.612) : l'heure déclarée ne recule plus de 72 h sans trace. 12 h au plus pour tous ; au-delà (72 h au plus),
 * seul un responsable HACCP (haccp.manage) peut l'envoyer. L'heure de réception (serveur) est gardée à côté et affichée
 * dès que l'écart dépasse 15 minutes (« saisi en retard »).
 */
export type OfflineMark = { at: string; clientRef: string };
export { OFFLINE_MAX_HOURS };
export const OFFLINE_MAX_HOURS_MANAGER = 72;
/** Écart heure déclarée / heure de réception au-delà duquel l'enregistrement est marqué « saisi en retard ». */
export const LATE_ENTRY_MINUTES = 15;
/** Écart au-delà duquel les responsables HACCP sont prévenus. */
export const LATE_ALERT_MINUTES = 60;

const offlineSchema = z.object({
  at: z.string().datetime({ offset: true, message: "L'heure gardée par l'appareil est illisible : rouvrez la page." }),
  clientRef: z.string().uuid("Enregistrement hors ligne invalide"),
});

/** Contrôle d'une heure déclarée par l'appareil : pas dans le futur, 12 h au plus (72 h pour un responsable). */
export function checkDeclaredTime(at: Date, now: Date, canManage = false): Date {
  if (Number.isNaN(at.getTime()))
    throw new HaccpError("L'heure gardée par l'appareil est illisible : rouvrez la page.");
  if (at.getTime() > now.getTime() + 5 * 60_000)
    throw new HaccpError("Heure dans le futur : vérifiez l'heure de l'appareil.");
  const max = canManage ? OFFLINE_MAX_HOURS_MANAGER : OFFLINE_MAX_HOURS;
  if (at.getTime() < now.getTime() - max * 3600_000)
    throw new HaccpError(
      canManage
        ? `Saisie hors ligne trop ancienne (plus de ${max} h) : refaites-la.`
        : `Saisie hors ligne trop ancienne (plus de ${max} h) : refaites-la, ou demandez à un responsable HACCP.`,
    );
  return at;
}

export function offlineTime(o: OfflineMark, now: Date, canManage = false): Date {
  const v = offlineSchema.parse(o);
  return checkDeclaredTime(new Date(v.at), now, canManage);
}

/** En dessous, l'horloge de l'appareil est tenue pour juste. */
const CLOCK_TOLERANCE_MS = 2 * 60_000;

/**
 * Appli HACCP, tour 12 : tablette mal réglée. L'appareil envoie aussi l'heure qu'il croit être au moment de l'envoi : l'écart
 * avec le serveur corrige l'heure de la saisie. Avant, une horloge en avance faisait refuser les relevés faits sans réseau,
 * une horloge en retard les datait mal au registre. Sans cette heure (ancienne version de la page), rien ne change.
 */
export function correctedDeviceTime(at: string, sentAt: string | null | undefined, now: Date): string {
  const saisie = Date.parse(at),
    envoi = Date.parse(sentAt ?? "");
  if (!(envoi >= saisie) || Math.abs(now.getTime() - envoi) <= CLOCK_TOLERANCE_MS) return at;
  return new Date(now.getTime() - (envoi - saisie)).toISOString();
}

/** Minutes entre l'heure déclarée et l'heure de réception (0 si reçu à l'heure ou avant). */
export function lateMinutes(declaredAt: Date | string, receivedAt: Date | string): number {
  const d = new Date(receivedAt).getTime() - new Date(declaredAt).getTime();
  return d > 0 ? Math.floor(d / 60_000) : 0;
}

// Format créé une seule fois : le recréer à chaque ligne arrêtait le serveur une seconde sur trois ans de relevés (C13-208).
const SHORT = formatDiffere("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
const fmt = (d: Date | string) => SHORT.format(new Date(d));
const delay = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`);

/** Mention « saisi en retard » (écran, PDF, CSV), ou null si l'écart est de 15 minutes au plus. */
export function lateEntryText(declaredAt: Date | string, receivedAt: Date | string): string | null {
  const m = lateMinutes(declaredAt, receivedAt);
  if (m <= LATE_ENTRY_MINUTES) return null;
  return `saisi en retard : reçu le ${fmt(receivedAt)} (${delay(m)} après l'heure indiquée)`;
}

/**
 * Début du texte d'une alerte dont la mesure date de plus d'une heure (tablette restée sans réseau, C16-325) : « Mesuré le … ».
 * Sans cela, un frigo hors plage à midi et reçu le soir se lisait comme une panne du moment. Null si la mesure vient d'être faite.
 */
export function lateAlertNote(
  declaredAt: Date | string,
  receivedAt: Date | string,
  done: "Mesuré" | "Contrôlé" = "Mesuré",
): string | null {
  if (lateMinutes(declaredAt, receivedAt) <= LATE_ALERT_MINUTES) return null;
  return `${done} le ${fmt(declaredAt)}, reçu le ${fmt(receivedAt)}`;
}

/** Mention des registres et de leurs exports : « saisi hors ligne » et retard de réception, ou null si tout est à l'heure (C01-364). */
export const entryNote = (declaredAt: Date | string, receivedAt: Date | string, offline = false): string | null =>
  [offline && "saisi hors ligne", lateEntryText(declaredAt, receivedAt)].filter(Boolean).join(", ") || null;
