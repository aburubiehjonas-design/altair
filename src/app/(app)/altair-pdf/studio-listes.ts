"use client";
/** Favoris et outils récents d'AltairPDF, gardés dans le navigateur. */
import { useSyncExternalStore } from "react";

export const FAV_KEY = "altair-pdf-favoris";
export const RECENT_KEY = "altair-pdf-recents";
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; list: string[] }>();
const EMPTY: string[] = [];
/** Liste locale (favoris, récents) lue dans le navigateur ; même tableau tant que rien ne change. */
const readList = (k: string): string[] => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(k);
  } catch {
    return EMPTY;
  }
  const hit = cache.get(k);
  if (hit && hit.raw === raw) return hit.list;
  let list: string[] = EMPTY;
  try {
    const v = JSON.parse(raw ?? "[]");
    if (Array.isArray(v)) list = v.filter((x) => typeof x === "string").slice(0, 100);
  } catch {
    list = EMPTY;
  }
  cache.set(k, { raw, list });
  return list;
};
export const writeList = (k: string, list: string[]) => {
  try {
    localStorage.setItem(k, JSON.stringify(list));
  } catch {
    /* stockage plein ou refusé : la liste reste en l'état */
  }
  listeners.forEach((l) => l());
};
const subscribeLists = (l: () => void) => {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
};
export const useLocalList = (k: string) =>
  useSyncExternalStore(
    subscribeLists,
    () => readList(k),
    () => EMPTY,
  );
