/**
 * Météo du planning (v0.446), fonctions pures :
 *  - prévisions MET Norway (api.met.no, Locationforecast 2.0 « compact », GeoJSON) regroupées par jour de Paris :
 *    température mini et maxi des relevés du jour, pluie cumulée, pictogramme le plus marquant de la journée (8 h – 20 h) ;
 *  - station Météo-France la plus proche dans le fichier quotidien d'un département (colonnes NUM_POSTE, NOM_USUEL, LAT, LON).
 * Une valeur illisible reste null (« Donnée manquante »), jamais 0.
 */
import { addDays } from "@/lib/team/planning";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface ForecastDay {
  date: string;
  tMin: string | null;
  tMax: string | null;
  rainMm: string | null;
  symbol: string | null;
}

/** Coordonnées tronquées à 4 décimales (règle d'api.met.no) ; la clé du lieu météo. */
export function placeKey(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const t = (x: number) => (Math.trunc(x * 1e4) / 1e4).toFixed(4);
  return `${t(lat)},${t(lng)}`;
}

/** Date et heure de Paris d'un instant UTC. */
export function parisDateHour(iso: string): { date: string; hour: number } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) };
}

export type WeatherIcon = "soleil" | "eclaircies" | "nuages" | "brouillard" | "pluie" | "neige" | "orage";
/** Nom de chaque pictogramme, à l'écran et dans les réponses d'IA.LTAIR. */
export const WEATHER_LABELS: Record<WeatherIcon, string> = {
  soleil: "Soleil",
  eclaircies: "Éclaircies",
  nuages: "Nuageux",
  brouillard: "Brouillard",
  pluie: "Pluie",
  neige: "Neige",
  orage: "Orage",
};

/** Pictogramme ALTAIR d'un code MET Norway (« partlycloudy_day », « lightrainshowers_night », « heavysnow »…). */
export function iconOf(symbol: string | null | undefined): WeatherIcon | null {
  if (!symbol) return null;
  const s = symbol.replace(/_(day|night|polartwilight)$/, "");
  if (/thunder/.test(s)) return "orage";
  if (/snow|sleet/.test(s)) return "neige";
  if (/rain/.test(s)) return "pluie";
  if (s === "fog") return "brouillard";
  if (s === "cloudy") return "nuages";
  if (s === "partlycloudy") return "eclaircies";
  if (s === "clearsky" || s === "fair") return "soleil";
  return null;
}
const SEVERITY: Record<WeatherIcon, number> = {
  soleil: 0,
  eclaircies: 1,
  nuages: 2,
  brouillard: 3,
  pluie: 4,
  neige: 5,
  orage: 6,
};

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/**
 * Jours de prévision d'une réponse Locationforecast. Chaque relevé (horaire puis toutes les 6 h) compte pour son jour de
 * Paris ; la pluie suit la période « next_1_hours » tant que la série est horaire, puis « next_6_hours », sans double compte.
 * Les jours incomplets (moins de 3 relevés, ou pluie non couverte jusqu'à la fin du jour) gardent la pluie à null.
 */
export function parseMetnoForecast(json: unknown, today: string): ForecastDay[] {
  const series = (obj(obj(json)?.properties)?.timeseries as unknown[] | undefined) ?? [];
  type Acc = {
    temps: number[];
    rain: number;
    rainUntil: number;
    symbols: { sev: number; code: string }[];
    first: number;
  };
  const days = new Map<string, Acc>();
  const times = series.map((e) => Date.parse(String(obj(e)?.time ?? "")));
  let coveredUntil = -Infinity;
  series.forEach((e, i) => {
    const t = times[i]!;
    if (!Number.isFinite(t)) return;
    const ph = parisDateHour(new Date(t).toISOString());
    if (!ph || ph.date < today) return;
    const data = obj(obj(e)?.data);
    const acc = days.get(ph.date) ?? { temps: [], rain: 0, rainUntil: -Infinity, symbols: [], first: t };
    days.set(ph.date, acc);
    const temp = finite(obj(obj(data?.instant)?.details)?.air_temperature);
    if (temp !== null) acc.temps.push(temp);
    const n1 = obj(data?.next_1_hours),
      n6 = obj(data?.next_6_hours);
    const next = times[i + 1];
    if (t >= coveredUntil) {
      const hourly = n1 && next !== undefined && next - t === 3_600_000;
      const block = hourly ? n1 : n6;
      const mm = finite(obj(block?.details)?.precipitation_amount);
      if (block && mm !== null) {
        acc.rain += mm;
        coveredUntil = t + (hourly ? 1 : 6) * 3_600_000;
        acc.rainUntil = coveredUntil;
      }
    }
    // Pictogramme de la journée : le plus marquant entre 8 h et 20 h (heure de Paris).
    if (ph.hour >= 8 && ph.hour < 20) {
      const code = (obj(n1?.summary)?.symbol_code ?? obj(n6?.summary)?.symbol_code) as string | undefined;
      const ic = iconOf(code);
      if (code && ic) acc.symbols.push({ sev: SEVERITY[ic], code });
    }
  });
  const out: ForecastDay[] = [];
  for (const [date, a] of [...days.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    if (a.temps.length < 3) continue;
    const endOfDay = Date.parse(`${addDays(date, 1)}T00:00:00+01:00`) - 2 * 3_600_000; // marge d'heure d'été
    const sym = a.symbols.sort((x, y) => y.sev - x.sev)[0]?.code ?? null;
    out.push({
      date,
      tMin: oneDecimal(Math.min(...a.temps)),
      tMax: oneDecimal(Math.max(...a.temps)),
      rainMm: a.rainUntil >= endOfDay ? oneDecimal(a.rain) : null,
      symbol: sym,
    });
  }
  return out;
}

/** Distance en km entre deux points (formule de haversine). */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const a =
    Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Station la plus proche d'un point dans un fichier quotidien Météo-France, parmi celles qui mesurent la température
 * (TX renseigné au moins une fois dans les 30 derniers jours du fichier). null si le fichier n'a pas de colonnes LAT/LON.
 */
export function nearestStation(
  csv: string,
  lat: number,
  lng: number,
): { station: string; name: string | null; km: number } | null {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2) return null;
  const head = lines[0]!.split(";").map((h) => h.trim().replace(/^"|"$/g, "").toUpperCase());
  const iP = head.indexOf("NUM_POSTE"),
    iN = head.indexOf("NOM_USUEL"),
    iLat = head.indexOf("LAT"),
    iLon = head.indexOf("LON"),
    iTX = head.indexOf("TX"),
    iD = head.indexOf("AAAAMMJJ");
  if (iP < 0 || iLat < 0 || iLon < 0 || iTX < 0 || iD < 0) return null;
  let lastDate = "";
  const rows = lines.slice(1).map((l) => l.split(";").map((c) => c.trim().replace(/^"|"$/g, "")));
  for (const r of rows) if ((r[iD] ?? "") > lastDate) lastDate = r[iD]!;
  if (!/^\d{8}$/.test(lastDate)) return null;
  const since = addDays(`${lastDate.slice(0, 4)}-${lastDate.slice(4, 6)}-${lastDate.slice(6, 8)}`, -30).replaceAll(
    "-",
    "",
  );
  const seen = new Map<string, { name: string | null; km: number }>();
  for (const r of rows) {
    const p = r[iP];
    if (!p || seen.has(p) || (r[iD] ?? "") < since || (r[iTX] ?? "") === "") continue;
    const la = Number((r[iLat] ?? "").replace(",", ".")),
      lo = Number((r[iLon] ?? "").replace(",", "."));
    if (!Number.isFinite(la) || !Number.isFinite(lo) || (la === 0 && lo === 0)) continue;
    seen.set(p, { name: iN >= 0 ? r[iN] || null : null, km: distanceKm(lat, lng, la, lo) });
  }
  let best: { station: string; name: string | null; km: number } | null = null;
  for (const [station, v] of seen) if (!best || v.km < best.km) best = { station, ...v };
  return best;
}

export interface DayWeather {
  kind: "prevision" | "observe";
  tMin: string | null;
  tMax: string | null;
  rainMm: string | null;
  icon: WeatherIcon | null;
}

/** Pictogramme d'un jour observé sans prévision gardée : pluie si au moins 1 mm, sinon aucun (jamais inventé). */
export function dayIcon(d: { symbol: string | null; rainMm: string | null; kind: string }): WeatherIcon | null {
  const fromSymbol = iconOf(d.symbol);
  if (
    d.kind === "observe" &&
    d.rainMm !== null &&
    Number(d.rainMm) >= 1 &&
    fromSymbol !== "pluie" &&
    fromSymbol !== "neige" &&
    fromSymbol !== "orage"
  )
    return "pluie";
  return fromSymbol;
}

/** « 12° » arrondi au degré ; null si inconnu. */
export function degrees(v: string | null): string | null {
  if (v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return `${r === 0 ? 0 : r}°`;
}

/** « 4 mm » (pluie d'au moins 1 mm, arrondie au mm) ; null sinon. */
export function rainLabel(v: string | null): string | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? `${Math.round(n)} mm` : null;
}
