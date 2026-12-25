/**
 * Météo d'un jour au planning (v0.446, maquette validée par le porteur le 14/12/2026) : pictogramme, maxi en gras, mini
 * en gris, pluie en mm s'il pleut. Jours passés : observation Météo-France ; à venir : prévision MET Norway (crédit au survol).
 * Rien n'est affiché pour un jour inconnu (jamais de valeur inventée).
 */
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { WEATHER_LABELS, degrees, rainLabel, type DayWeather, type WeatherIcon } from "@/lib/weather/parse";

const ICONS: Record<WeatherIcon, { C: typeof Sun; cls: string }> = {
  soleil: { C: Sun, cls: "text-wait-2" },
  eclaircies: { C: CloudSun, cls: "text-wait-2" },
  nuages: { C: Cloud, cls: "text-muted" },
  brouillard: { C: CloudFog, cls: "text-muted" },
  pluie: { C: CloudRain, cls: "text-sky" },
  neige: { C: CloudSnow, cls: "text-sky-2" },
  orage: { C: CloudLightning, cls: "text-violet" },
};

export function weatherTitle(w: DayWeather, station: string | null): string {
  const what = w.icon ? `${WEATHER_LABELS[w.icon]}. ` : "";
  return w.kind === "observe"
    ? `${what}Observé par Météo-France${station ? `, station ${station}` : ""}`
    : `${what}Prévision, données MET Norway (CC BY 4.0)`;
}

export function DayWeatherBadge({
  w,
  station,
  className,
  date,
}: {
  w: DayWeather | undefined;
  station: string | null;
  className?: string;
  date: string;
}) {
  if (!w) return null;
  const max = degrees(w.tMax),
    min = degrees(w.tMin),
    rain = rainLabel(w.rainMm);
  if (!max && !min && !w.icon) return null;
  const I = w.icon ? ICONS[w.icon] : null;
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 text-xs font-normal leading-none",
        w.kind === "prevision" && "opacity-80",
        className,
      )}
      title={weatherTitle(w, station)}
      data-day-weather={date}
      data-weather-kind={w.kind}
    >
      {I && w.icon && <I.C className={cn("h-4 w-4 shrink-0", I.cls)} aria-label={WEATHER_LABELS[w.icon]} />}
      {max && <span className="font-semibold text-fg">{max}</span>}
      {min && <span className="text-muted">{min}</span>}
      {rain && <span className="text-xs text-sky">{rain}</span>}
    </span>
  );
}
