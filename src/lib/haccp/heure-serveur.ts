import { signalDelai } from "@/lib/web/signal-delai";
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

/** Heure du serveur à cet instant, d'après le dernier écart mesuré. */
export const heureServeur = () => Date.now() + lireEcart(readStored(CLE), Date.now());

let mesure: Promise<number | null> | null = null;

/**
 * Demande l'heure au serveur ; `null` sans réseau (le dernier écart connu sert encore). Une seule demande à la fois pour
 * toute la page : chaque chronomètre faisait la sienne, douze refroidissements en cours en envoyaient douze (tour 65).
 */
export function mesurerEcart(): Promise<number | null> {
  mesure ??= (async () => {
    try {
      const debut = Date.now();
      const r = await fetch("/api/health", { cache: "no-store", signal: signalDelai(8000) });
      const e = ecartHorloge(r.headers.get("date"), debut, Date.now());
      if (e !== null) writeStored(CLE, e ? `${e}|${Date.now()}` : null);
      return e;
    } catch {
      return null;
    }
  })().finally(() => {
    mesure = null;
  });
  return mesure;
}

/**
 * Heure du serveur, tenue à jour toutes les `chaque` ms. Les chronomètres (refroidissement, remise en température) partent de
 * l'heure du serveur : sur une tablette en avance de 40 minutes, ils annonçaient « délai dépassé » et réclamaient une action
 * corrective ; en retard, ils ne prévenaient plus (appli HACCP, tour 25). Sans réseau, le dernier écart mesuré sert encore.
 *
 * `depart` est l'heure à laquelle le serveur a préparé la page : le premier affichage part d'elle, puis l'heure courante prend
 * le relais aussitôt. Partir de l'horloge de l'appareil donnait un autre texte que celui reçu (tablette mal réglée, ou page
 * ouverte au changement de minute) : React jetait l'écran préparé et le refaisait entièrement (tour 38).
 */
export function useHeureServeur(chaque: number, depart: number): number {
  const [ecart, setEcart] = useState(0);
  const [now, setNow] = useState(depart);
  useEffect(() => {
    let fini = false;
    const mesurer = async () => {
      const e = await mesurerEcart();
      if (!fini && e !== null) setEcart(e);
    };
    const tic = () => setNow(Date.now());
    // Tablette sortie de veille : l'heure affichée était celle d'avant, et l'horloge a pu être réglée entre-temps.
    const reveil = () => {
      if (document.visibilityState !== "visible") return;
      tic();
      void mesurer();
    };
    const debut = setTimeout(() => {
      setEcart(lireEcart(readStored(CLE), Date.now()));
      tic();
      void mesurer();
    });
    const t = setInterval(tic, chaque);
    document.addEventListener("visibilitychange", reveil);
    return () => {
      fini = true;
      clearTimeout(debut);
      clearInterval(t);
      document.removeEventListener("visibilitychange", reveil);
    };
  }, [chaque]);
  return now + ecart;
}
