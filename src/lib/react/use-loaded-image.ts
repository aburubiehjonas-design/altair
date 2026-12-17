import { useEffect, useRef, useState } from "react";

/** Charge une image dans le navigateur (aperçus d'affiches, Studio, réseaux sociaux). */
export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

/**
 * Image chargée pour `url`, ou `null` tant qu'elle charge, sans adresse ou après une erreur
 * (`onError` est alors appelé). L'image d'une adresse précédente n'est jamais renvoyée.
 */
export function useLoadedImage(url: string | null, onError?: () => void): HTMLImageElement | null {
  const [loaded, setLoaded] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const report = useRef(onError);
  useEffect(() => {
    report.current = onError;
  });
  useEffect(() => {
    if (!url) return;
    let live = true;
    loadImage(url)
      .then((img) => {
        if (live) setLoaded({ url, img });
      })
      .catch(() => {
        if (live) report.current?.();
      });
    return () => {
      live = false;
    };
  }, [url]);
  return url && loaded?.url === url ? loaded.img : null;
}
