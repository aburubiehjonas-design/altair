"use client";
import { useState, type ReactNode } from "react";

/**
 * C01-093 : la page ouverte reste en place, cachée, pendant que la tablette demande « Qui êtes-vous ? ». La retirer perdait
 * les photos déjà prises et tout ce que l'écran suit lui-même. Première ouverture : rien à garder, la page n'est pas montée.
 */
export function BehindGate({ closed, children }: { closed: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(!closed);
  if (!closed && !opened) setOpened(true);
  return <div hidden={closed}>{opened ? children : null}</div>;
}
