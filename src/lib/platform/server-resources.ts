/**
 * Ressources du serveur (audit 360° chantier 14) : mémoire, disque et charge, lus sur la machine à l'affichage. Une mesure
 * impossible est « inconnue », jamais 0. Seuils : prévenir assez tôt pour agir avant la panne.
 */
import { readFile, statfs } from "node:fs/promises";
import os from "node:os";

export type ResourceStatus = "ok" | "attention" | "panne" | "inconnu";
export type Resource = { code: string; label: string; status: ResourceStatus; detail: string };

const GB = 1024 ** 3;
const go = (bytes: number) => `${(bytes / GB).toFixed(1).replace(".", ",")} Go`;
export const DISK_ATTENTION = 80;
export const DISK_PANNE = 92;
export const MEMORY_ATTENTION = 85;
export const MEMORY_PANNE = 95;

/** Part utilisée en %, avec les seuils donnés. `null` : non mesuré. */
export function usageCheck(
  code: string,
  label: string,
  m: { used: number; total: number } | null,
  [attention, panne]: readonly [number, number],
): Resource {
  if (!m || !(m.total > 0) || !(m.used >= 0)) return { code, label, status: "inconnu", detail: "Mesure impossible." };
  const pct = Math.round((m.used / m.total) * 100);
  return {
    code,
    label,
    status: pct >= panne ? "panne" : pct >= attention ? "attention" : "ok",
    detail: `${pct}\u00a0% utilisés (${go(m.used)} sur ${go(m.total)}, alerte à ${attention}\u00a0%).`,
  };
}

/** Charge moyenne sur 5 minutes, rapportée au nombre de processeurs : au-delà de 1, des tâches attendent. */
export function loadCheck(load5: number | null, cpus: number): Resource {
  const base = { code: "charge", label: "Charge du serveur" };
  if (load5 === null || !(cpus > 0)) return { ...base, status: "inconnu", detail: "Mesure impossible." };
  const pct = Math.round((load5 / cpus) * 100);
  return {
    ...base,
    status: pct >= 200 ? "panne" : pct >= 100 ? "attention" : "ok",
    detail: `${pct}\u00a0% des ${cpus} processeurs sur 5 minutes (alerte à 100\u00a0%).`,
  };
}

/** Mémoire vraiment occupée d'après /proc/meminfo (le cache de Linux est libérable : il ne compte pas). */
export function parseMeminfo(txt: string): { used: number; total: number } | null {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+) kB`, "m").exec(txt)?.[1] ?? NaN);
  const total = kb("MemTotal"),
    free = kb("MemAvailable");
  return Number.isFinite(total) && Number.isFinite(free) ? { used: (total - free) * 1024, total: total * 1024 } : null;
}

export async function serverResources(): Promise<Resource[]> {
  const memory = await readFile("/proc/meminfo", "utf8").then(parseMeminfo, () => null);
  const disk = await statfs("/").then(
    (s) => ({ used: (s.blocks - s.bfree) * s.bsize, total: (s.blocks - s.bfree + s.bavail) * s.bsize }),
    () => null,
  );
  const load = os.loadavg()[1];
  return [
    usageCheck("disque", "Disque du serveur", disk, [DISK_ATTENTION, DISK_PANNE]),
    usageCheck("memoire", "Mémoire du serveur", memory, [MEMORY_ATTENTION, MEMORY_PANNE]),
    loadCheck(process.platform === "win32" ? null : (load ?? null), os.availableParallelism()),
  ];
}
