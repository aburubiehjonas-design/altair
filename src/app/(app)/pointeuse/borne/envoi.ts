import { SessionPerdue, demanderJson } from "@/lib/web/demande-json";

export { SessionPerdue as AppareilRetire };

/** Demande de la borne à ALTAIR (route /tablette/borne), abandonnée au bout de `ms`. */
export const demanderBorne = <T>(demande: string, donnees: object, ms: number): Promise<T> =>
  demanderJson<T>("/tablette/borne", { demande, ...donnees }, ms);
