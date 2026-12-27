"use client";
import dynamic from "next/dynamic";
import { auRetourDuReseau } from "@/lib/web/au-retour-du-reseau";

/**
 * Import de mercuriale sur la fiche fournisseur : affiché seulement tant que le fournisseur n'a aucun prix. Son code n'est
 * chargé que dans ce cas, pour que les autres fiches s'ouvrent plus légères (`pnpm budget:poids`).
 */
export const PriceImportLater = dynamic(() =>
  auRetourDuReseau(() => import("./tarifs/price-import-form").then((m) => m.PriceImportForm)),
);
