/**
 * Lecture page par page des grandes sorties de Poppler (C13-198). Le texte de 1 000 pages lu d'une traite arrêtait le serveur
 * plus d'une seconde pour tout le monde : les autres personnes sont servies entre deux pages.
 */
import { setImmediate } from "node:timers/promises";

/** `read` reçoit chaque page, de sa balise `<page` à la suivante. */
export async function pageByPage<T>(markup: string, read: (page: string) => T[]): Promise<T[]> {
  const out: T[] = [];
  for (const page of markup.split("<page ").slice(1)) {
    out.push(...read(`<page ${page}`));
    await setImmediate();
  }
  return out;
}
