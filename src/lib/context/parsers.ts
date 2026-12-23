/**
 * Lecture des données publiques de contexte (v0.143.0), fonctions pures et tolérantes :
 *  - INSEE BDM (SDMX-ML) : observations `<Obs TIME_PERIOD="2026-09" OBS_VALUE="81.2" …/>` d'une série identifiée par son idbank ;
 *  - Météo-France, données climatologiques de base quotidiennes (CSV « ; », un fichier compressé par département) :
 *    colonnes NUM_POSTE, AAAAMMJJ, RR (pluie, mm), TN (min, °C), TX (max, °C).
 * Une valeur illisible ou absente reste null (« Donnée manquante »), jamais 0.
 */

/** Séries INSEE retenues (idbank lus sur insee.fr le 01/12/2026, fréquence mensuelle à confirmer au premier appel). */
export const INSEE_SERIES = {
  paris_hotel_occupancy: { idbank: "010599005", label: "Taux d'occupation dans l'hôtellerie - Paris", unit: "%" },
  /** v0.764 : SMIC horaire brut et minimum garanti, idbank relus par un appel réel le 21/12/2026 (12,51 € et 4,39 € en 12/2026). */
  smic_horaire_brut: { idbank: "000822484", label: "Montant du SMIC brut horaire", unit: "€" },
  minimum_garanti: { idbank: "000822483", label: "Montant du minimum garanti", unit: "€" },
} as const;

/** Station météo de référence pour Paris : Paris-Montsouris (NUM_POSTE 75114001) ; à défaut, la première station du fichier. */
export const METEO_PARIS = { department: "75", station: "75114001", label: "Paris-Montsouris" } as const;
export const METEO_DATASET_ID = "6569b51ae64326786e4e8e1a";

const NUM = /^-?\d+(\.\d+)?$/;
const num = (v: string | undefined | null) => {
  if (v === undefined || v === null) return null;
  const t = v.trim().replace(",", ".");
  return t !== "" && NUM.test(t) ? t : null;
};

/** Observations d'une réponse SDMX-ML de la BDM. Périodes mensuelles (AAAA-MM) seulement ; le reste est ignoré. */
export function parseInseeSdmx(xml: string): { period: string; value: string | null }[] {
  const out: { period: string; value: string | null }[] = [];
  for (const m of xml.matchAll(/<Obs\b([^>]*)\/?>/g)) {
    const attrs = m[1] ?? "";
    const tp = /TIME_PERIOD="([^"]+)"/.exec(attrs)?.[1];
    if (!tp || !/^\d{4}-(0[1-9]|1[0-2])$/.test(tp)) continue;
    const ov = /OBS_VALUE="([^"]*)"/.exec(attrs)?.[1];
    // OBS_STATUS « O » (manquant) ou valeur « NaN » : Donnée manquante.
    out.push({ period: `${tp}-01`, value: num(ov) });
  }
  return out.sort((a, b) => a.period.localeCompare(b.period));
}

export interface DailyWeather {
  date: string;
  rainMm: string | null;
  tMin: string | null;
  tMax: string | null;
  station: string;
}

/** Lignes quotidiennes d'une station dans un fichier CSV Météo-France (séparateur « ; », en-tête sur la première ligne). */
export function parseMeteoCsv(csv: string, station: string = METEO_PARIS.station, since?: string): DailyWeather[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) return [];
  const head = lines[0]!.split(";").map((h) => h.trim().replace(/^"|"$/g, "").toUpperCase());
  const col = (n: string) => head.indexOf(n);
  const iPoste = col("NUM_POSTE"),
    iDate = col("AAAAMMJJ"),
    iRR = col("RR"),
    iTN = col("TN"),
    iTX = col("TX");
  if (iPoste < 0 || iDate < 0) return [];
  const rows = lines.slice(1).map((l) => l.split(";").map((c) => c.trim().replace(/^"|"$/g, "")));
  const stations = [...new Set(rows.map((r) => r[iPoste]!))];
  const chosen = stations.includes(station) ? station : stations[0];
  const out: DailyWeather[] = [];
  for (const r of rows) {
    if (r[iPoste] !== chosen) continue;
    const d = r[iDate] ?? "";
    if (!/^\d{8}$/.test(d)) continue;
    const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    if (since && date < since) continue;
    out.push({
      date,
      rainMm: iRR >= 0 ? num(r[iRR]) : null,
      tMin: iTN >= 0 ? num(r[iTN]) : null,
      tMax: iTX >= 0 ? num(r[iTX]) : null,
      station: chosen!,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Choisit dans la liste des ressources du jeu de données data.gouv.fr le fichier quotidien le plus récent du département
 * (titre « QUOT_departement_75_periode_2025-2026_RR-T-Vent »). null si aucun ne correspond.
 */
export function pickMeteoResource(
  resources: readonly { title?: string; url?: string }[],
  department: string = METEO_PARIS.department,
): string | null {
  const re = new RegExp(`QUOT_departement_${department}_periode_(\\d{4})-(\\d{4})_RR-T-Vent`, "i");
  let best: { end: number; url: string } | null = null;
  for (const r of resources) {
    const m = re.exec(r.title ?? "") ?? re.exec(r.url ?? "");
    if (!m || !r.url || !/^https:\/\//.test(r.url)) continue;
    const end = Number(m[2]);
    if (!best || end > best.end) best = { end, url: r.url };
  }
  return best?.url ?? null;
}

/** Libellé court de la météo d'un jour : « 12° · pluie 3 mm » ; null si rien n'est connu. */
export function weatherLabel(w: { tMax: string | null; rainMm: string | null } | undefined): string | null {
  if (!w) return null;
  const parts: string[] = [];
  if (w.tMax !== null) parts.push(`${Math.round(Number(w.tMax))}°`);
  if (w.rainMm !== null)
    parts.push(Number(w.rainMm) >= 1 ? `pluie ${w.rainMm.replace(/\.0+$/, "").replace(".", ",")} mm` : "sec");
  return parts.length ? parts.join(" · ") : null;
}

/** Résumé d'une période : jours connus, moyenne des maximales, jours de pluie (≥ 1 mm), occupation hôtelière des mois. */
export function contextSummary(
  weather: ReadonlyMap<string, { tMax: string | null; rainMm: string | null }>,
  hotels: ReadonlyMap<string, string | null>,
  period: { from: string; to: string },
) {
  const days = [...weather.entries()].filter(([d]) => d >= period.from && d <= period.to).map(([, w]) => w);
  const tmax = days.map((d) => d.tMax).filter((v): v is string => v !== null);
  const rain = days.map((d) => d.rainMm).filter((v): v is string => v !== null);
  const avg = tmax.length ? (tmax.reduce((a, v) => a + Number(v) * 10, 0) / tmax.length / 10).toFixed(1) : null;
  const months: { month: string; occupancyPct: string | null }[] = [];
  // Mois comptés en nombres (an × 12 + mois) : une année à 5 chiffres (adresse « 9999-12 ») ne fait plus tourner la boucle
  // sans fin, et une période de plus de 10 ans est coupée.
  const idx = (d: string) => {
    const [y, mm] = d.slice(0, 7).split("-").map(Number) as [number, number];
    return y * 12 + mm - 1;
  };
  const last = idx(period.to);
  for (let i = idx(period.from); Number.isFinite(i) && i <= last && months.length < 120; i++) {
    const m = `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
    months.push({ month: m, occupancyPct: hotels.get(m) ?? null });
  }
  return {
    knownDays: days.length,
    avgMaxTemp: avg,
    rainyDays: rain.length ? rain.filter((v) => Number(v) >= 1).length : null,
    months,
  };
}
