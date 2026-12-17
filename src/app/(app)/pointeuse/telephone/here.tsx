"use client";
import { useState } from "react";

/** Remplit la latitude et la longitude avec la position de cet appareil (à faire sur place, depuis la tablette de la borne par exemple). */
export function UseHere() {
  const [msg, setMsg] = useState<string | null>(null);
  const fill = () => {
    if (!("geolocation" in navigator)) {
      setMsg("Cet appareil ne donne pas sa position.");
      return;
    }
    setMsg("Lecture de la position…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const set = (id: string, v: string) => {
          const el = document.getElementById(id) as HTMLInputElement | null;
          if (el) el.value = v;
        };
        set("geo-lat", p.coords.latitude.toFixed(6));
        set("geo-lng", p.coords.longitude.toFixed(6));
        setMsg(`Position relevée (précision ± ${Math.round(p.coords.accuracy)} m). Enregistrez pour l'appliquer.`);
      },
      () =>
        setMsg(
          "Position refusée ou indisponible : autorisez la localisation pour ALTAIR, ou saisissez les coordonnées.",
        ),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={fill}
        className="h-9 rounded-btn border border-border px-3 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      >
        Utiliser la position de cet appareil
      </button>
      {msg && (
        <span role="status" className="text-xs text-muted">
          {msg}
        </span>
      )}
    </div>
  );
}
