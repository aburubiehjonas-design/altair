import { logged } from "@/lib/fallback";

/** Le temps que les premières pages d'après une mise en ligne soient servies. */
const DELAI = 15_000;
let prevu = false;

/** Appelé par le cadre des pages : une fois par serveur, IA.LTAIR se prépare peu après la première page ouverte (C10-160). */
export function prevoirEveil(env: string | undefined = process.env.NODE_ENV): boolean {
  if (prevu || env !== "production") return false;
  prevu = true;
  setTimeout(() => {
    import("./eveil").then((m) => m.preparerIaltair()).catch(logged("ialtair-eveil", undefined));
  }, DELAI).unref();
  return true;
}
