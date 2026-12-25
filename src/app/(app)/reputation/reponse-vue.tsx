"use client";
import { useEffect, useRef, useState } from "react";

/** Un formulaire envoie ses retours à la ligne en « \r\n », la zone de saisie les montre en « \n » (C12-071). */
const lisse = (t: string) => t.replace(/\r\n?/g, "\n").trim();

/**
 * Empreinte du texte sur lequel la personne travaille. La page se met à jour seule : tant que la zone montre le texte
 * enregistré, on suit ; dès qu'elle est modifiée, on garde l'empreinte de départ, pour que le serveur voie si un collègue a
 * réécrit la réponse ou la note entre-temps (C12-061).
 */
export function ReponseVue({ vue, texte }: { vue: string; texte: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [lue, setLue] = useState(vue);
  useEffect(() => {
    const zone = ref.current?.form?.querySelector("textarea");
    if (!zone || lisse(zone.value) === lisse(texte)) setLue(vue);
  }, [vue, texte]);
  return <input ref={ref} type="hidden" name="vue" value={lue} />;
}
