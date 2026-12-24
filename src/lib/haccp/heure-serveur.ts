import { useEffect, useState } from "react";
import { readStored, writeStored } from "@/lib/react/use-stored";

const CLE = "altair-haccp-ecart-horloge";
/** En dessous, l'horloge de l'appareil est tenue pour juste (comme `correctedDeviceTime`). */
const TOLERANCE_MS = 2 * 60_000;
/** Écart relu sans réseau : oublié au-delà, l'horloge a pu être remise à l'heure. */
const GARDE_MS = 12 * 3_600_000;

/** Avance du serveur sur l'appareil, d'après l'en-tête « Date » d'une réponse reçue entre `debut` et `fin`. */
export function ecartHorloge(date: string | null, debut: number, fin: number): number | null {
  const serveur = Date.parse(date ?? "");
  if (Number.isNaN(serveur) || fin < debut) return null;
  const ecart = serveur - (debut + fin) / 2;
  return Math.abs(ecart) <= TOLERANCE_MS ? 0 : Math.round(ecart);
}

export function lireEcart(raw: string | null, now: number): number {
  const [ecart, at] = (raw ?? "").split("|").map(Number);
  return raw && Number.isFinite(ecart) && Number.isFinite(at) && Math.abs(now - at!) <= GARDE_MS ? ecart! : 0;
}

/**
 * Heure du serveur, tenue à jour toutes les `chaque` ms. Les chronomètres (refroidissement, remise en température) partent de
 * l'heure du serveur : sur une tablette en avance de 40 minutes, ils annonçaient « délai dépassé » et réclamaient une action
 * corrective ; en retard, ils ne prévenaient plus (appli HACCP, tour 25). Sans réseau, le dernier écart mesuré sert encore.
 */
export function useHeureServeur(chaque: number): number {
  const [ecart, setEcart] = useState(() =>
    typeof window === "undefined" ? 0 : lireEcart(readStored(CLE), Date.now()),
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let fini = false;
    const mesurer = async () => {
      try {
        const debut = Date.now();
        const r = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(8000) });
        const e = ecartHorloge(r.headers.get("date"), debut, Date.now());
        if (fini || e === null) return;
        writeStored(CLE, e ? `${e}|${Date.now()}` : null);
        setEcart(e);
      } catch {
        /* sans réseau : dernier écart connu */
      }
    };
    const tic = () => setNow(Date.now());
    // Tablette sortie de veille : l'heure affichée était celle d'avant, et l'horloge a pu être réglée entre-temps.
    const reveil = () => {
      if (document.visibilityState !== "visible") return;
      tic();
      void mesurer();
    };
    void mesurer();
    const t = setInterval(tic, chaque);
    document.addEventListener("visibilitychange", reveil);
    return () => {
      fini = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", reveil);
    };
  }, [chaque]);
  return now + ecart;
}
