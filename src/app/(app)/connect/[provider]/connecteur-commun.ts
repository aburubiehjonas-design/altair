/** Page d'un connecteur : type et dates communs (voir `page.tsx`). */
import { connectorDetail } from "@/lib/services/account/connect";

export const when = (x: Date | null) =>
  x
    ? x.toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

export type Connecteur = NonNullable<Awaited<ReturnType<typeof connectorDetail>>>;
