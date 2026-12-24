/**
 * Texte chiffré au repos (audit sécurité, tour 1, K-703) : colonne `text` dont le contenu est scellé en AES-256-GCM
 * (`secret-box`) à l'écriture et ouvert à la lecture, sans que les services changent. Sert aux données de santé
 * (allergies des clients, RGPD art. 9) : une copie de la base, un export SQL ou l'explorateur de la plateforme ne montrent
 * plus que « v1.… ».
 *
 * Transition : une valeur ancienne encore en clair se lit telle quelle et est scellée par `sealPlainHealthData`
 * (passage de nuit de la conservation). Sans clé de chiffrement (poste de développement), la valeur reste en clair ; en
 * production l'écriture est refusée plutôt que de garder une donnée de santé lisible.
 */
import { customType } from "drizzle-orm/pg-core";
import { encryptionAvailable, open, seal } from "@/lib/auth/secret-box";

const SEALED = /^v1\.[\w-]+\.[\w-]+\.[\w-]+$|^v2\.[0-9a-f]{8}\.[\w-]+\.[\w-]+\.[\w-]+$/;
export const isSealedText = (v: string) => SEALED.test(v);

/** Valeur montrée quand un texte scellé ne s'ouvre plus (clé retirée trop tôt) : jamais d'erreur sur toute la page. */
export const UNREADABLE_TEXT = "[texte chiffré illisible]";

export function sealText(plain: string, env: Record<string, string | undefined> = process.env): string {
  if (!plain || isSealedText(plain)) return plain;
  if (encryptionAvailable()) return seal(plain);
  if (env.NODE_ENV === "production")
    throw new Error(
      "Rien n'a été enregistré : la protection des données de santé est arrêtée. Prévenez ALTAIR depuis l'aide.",
    );
  return plain;
}

export function openText(stored: string): string {
  if (!isSealedText(stored)) return stored;
  try {
    return open(stored);
  } catch {
    console.error("[texte chiffré] illisible avec les clés connues");
    return UNREADABLE_TEXT;
  }
}

export const sealedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => sealText(v),
  fromDriver: (v) => openText(v),
});

/** Colonnes scellées par `sealedText` (rotation des clés et rattrapage des valeurs en clair). */
export const SEALED_TEXT_COLUMNS = [
  { table: "customers", column: "allergies" },
  { table: "accident_records", column: "person_name" },
  { table: "accident_records", column: "circumstances" },
  { table: "accident_records", column: "injury" },
  { table: "accident_records", column: "care" },
  { table: "accident_records", column: "cancel_reason" },
] as const;
