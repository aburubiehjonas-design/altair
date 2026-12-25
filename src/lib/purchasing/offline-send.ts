// Saisies Achats gardées sur l'appareil faute de réseau (réception, comptage) : clés et règles communes.

export const OFFLINE_SEND_PREFIX = "altair.achats.envoi.";
const REFUSED = ".refus";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export { isRedirect } from "@/lib/web/coupure-reseau";

/** Formulaire gardé : ses champs, et le compte qui l'a rempli (absent des saisies d'avant le tour 35 du chantier 13). */
export interface KeptForm {
  account: string | null;
  fields: [string, string][];
}
export const writeKeptForm = (f: KeptForm): string => JSON.stringify(f);
export function readKeptForm(raw: string | null): KeptForm | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    const { account = null, fields } = (Array.isArray(v) ? { fields: v } : (v ?? {})) as Partial<KeptForm>;
    const ok =
      Array.isArray(fields) &&
      fields.every((f) => Array.isArray(f) && typeof f[0] === "string" && typeof f[1] === "string");
    return ok ? { account: typeof account === "string" ? account : null, fields } : null;
  } catch {
    return null;
  }
}

export interface KeptSend {
  key: string;
  kind: "reception" | "inventaire";
  /** Écran qui l'envoie. */
  href: string;
  /** Même écran, sans l'ancre. */
  path: string;
  refused: boolean;
}

/** Saisies en attente parmi les clés de l'appareil. */
export function keptSends(keys: readonly string[]): KeptSend[] {
  return keys
    .filter((k) => k.startsWith(OFFLINE_SEND_PREFIX) && !k.endsWith(REFUSED))
    .flatMap((key) => {
      const [kind, id] = key.slice(OFFLINE_SEND_PREFIX.length).split(".");
      if (!id || !UUID.test(id) || (kind !== "reception" && kind !== "inventaire")) return [];
      const path = kind === "reception" ? `/achats/commandes/${id}` : `/stocks/inventaires/${id}`;
      return [
        {
          key,
          kind,
          path,
          href: kind === "reception" ? `${path}#reception` : path,
          refused: keys.includes(key + REFUSED),
        } satisfies KeptSend,
      ];
    });
}
