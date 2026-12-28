"use client";
import { useEffect, useState } from "react";
import { vientDeLaCopie } from "./copie-gardee";

/** Vrai tant que l'écran affiché est la copie gardée sur le téléphone ; `preparedAt` change dès qu'ALTAIR a répondu à nouveau. */
export function usePageGardee(preparedAt: string): boolean {
  const [copy, setCopy] = useState(false);
  const [openedAt] = useState(preparedAt);
  useEffect(() => {
    void vientDeLaCopie().then(setCopy);
  }, []);
  return copy && preparedAt === openedAt;
}
