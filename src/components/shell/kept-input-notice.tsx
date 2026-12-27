"use client";
import { useEffect, useState } from "react";
import { AuthNotice } from "@/app/inscription/notice";
import { saisieEnAttente } from "@/lib/web/saisie-gardee";

/** Page de connexion : dit pourquoi on y est et que la saisie n'est pas perdue. */
export function KeptInputNotice() {
  const [garde, setGarde] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGarde(!!saisieEnAttente()), 50);
    return () => clearTimeout(t);
  }, []);
  if (!garde) return null;
  return (
    <AuthNotice tone="warning">
      Votre session a expiré. Reconnectez-vous : votre saisie est gardée et sera remise dans le formulaire.
    </AuthNotice>
  );
}
