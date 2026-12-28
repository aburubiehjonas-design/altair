/**
 * Pendant qu'une lecture gardée est refaite, rien ne vient de la mémoire de la page (CA10-14). Une page lit ses réglages une fois
 * (`parAffichage`) ; s'ils changent ensuite, avant qu'une lecture gardée ne soit refaite, celle-ci mêlerait les anciens réglages à
 * une empreinte à jour, et resterait fausse pour tout le monde jusqu'à un jour.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** Un seul contexte pour toutes les copies de ce module : Next.js en compile une par page et par route (ARC-07). */
const PARTAGE = Symbol.for("altair.lecture.neuve");
const contexte = ((globalThis as unknown as Record<symbol, AsyncLocalStorage<true> | undefined>)[PARTAGE] ??=
  new AsyncLocalStorage<true>());

export const lireANeuf = <T>(lire: () => Promise<T>): Promise<T> => contexte.run(true, lire);
export const luANeuf = (): boolean => contexte.getStore() === true;
