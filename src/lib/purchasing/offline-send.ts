// Saisies Achats gardées sur l'appareil faute de réseau (réception, comptage) : clés et règles communes.

export const OFFLINE_SEND_PREFIX = "altair.achats.envoi.";
const REFUSED = ".refus";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Redirection demandée par une action serveur : l'envoi a réussi. */
export const isRedirect = (e: unknown): boolean =>
  !!e && typeof e === "object" && String((e as { digest?: unknown }).digest ?? "").startsWith("NEXT_REDIRECT");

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
