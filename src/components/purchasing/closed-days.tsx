"use client";
import { createContext, useContext, type ReactNode } from "react";

const Closed = createContext<readonly string[]>([]);

/** Jours de fermeture du restaurant de la page, lus par les choix de date de livraison. */
export function ClosedDays({ days, children }: { days: readonly string[]; children: ReactNode }) {
  return <Closed.Provider value={days}>{children}</Closed.Provider>;
}

export const useClosedDays = () => useContext(Closed);
