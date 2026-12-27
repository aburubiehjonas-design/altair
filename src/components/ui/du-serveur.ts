"use client";
import { useSyncExternalStore } from "react";

const jamais = () => () => {};

/** Vrai pendant l'écriture par le serveur et la mise en route de la page ; faux en passant d'une page à l'autre. */
export const useDuServeur = () =>
  useSyncExternalStore(
    jamais,
    () => false,
    () => true,
  );

/** Écran de téléphone (à n'appeler que dans le navigateur). */
export const petitEcran = () => window.matchMedia("(max-width: 767.98px)").matches;
