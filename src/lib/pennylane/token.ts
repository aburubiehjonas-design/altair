import { open } from "@/lib/auth/secret-box";
import { PennylaneError } from "./client";

/** Jeton enregistré mais indéchiffrable (sauvegarde restaurée avec une autre clé de chiffrement, valeur abîmée). */
export const UNREADABLE_TOKEN =
  "Jeton Pennylane enregistré illisible par ALTAIR. Créez-en un nouveau dans Pennylane, puis reliez-le de nouveau.";

/**
 * Jeton Pennylane déchiffré. Une clé illisible est une erreur Pennylane expliquée à l'écran (C19-088), jamais une page en
 * erreur : l'appelant la traite comme un refus de Pennylane.
 */
export function openPennylaneToken(sealed: string): string {
  try {
    return open(sealed);
  } catch (e) {
    console.error("[pennylane] clé enregistrée illisible", (e as Error).message);
    throw new PennylaneError(UNREADABLE_TOKEN);
  }
}
