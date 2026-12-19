import type { Metadata } from "next";
import { currentSession } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/services/platform/platform";

/**
 * Titre d'une page de l'administration ALTAIR (audit admin AA-11, v0.580) : donné seulement au super-administrateur.
 * Un autre compte reçoit « Page introuvable », comme le contenu de la page : rien ne trahit l'existence de la console.
 */
export function platformMetadata(title: string): () => Promise<Metadata> {
  return async () => {
    const s = await currentSession();
    return { title: s && (await isPlatformAdmin(s.user.id)) ? title : "Page introuvable" };
  };
}
