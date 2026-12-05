/**
 * Alerte « application déconnectée » (V2 §3) : commune au test de connexion, aux synchronisations Pennylane et aux
 * lectures des plateformes. Module sans dépendance vers les connecteurs (évite les imports circulaires).
 */
import { eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { APPS } from "@/lib/integrations/apps";
import { CONNECTORS } from "@/lib/integrations/registry";
import { dispatchNotification, membersWith } from "./notification-center";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Prévient les personnes qui gèrent les connexions qu'une application ne répond plus, une seule fois par panne :
 * seulement si la connexion était en bon état juste avant (statut différent de « error » et aucun échec en cours).
 */
export async function alertConnectionLost(tx: DB | Tx, c: { organizationId: string; establishmentId: string | null; provider: string; status: string; consecutiveFailures?: number }, message: string) {
  if (c.status === "error" || (c.consecutiveFailures ?? 0) > 0) return 0;
  const to = await membersWith(tx, c.organizationId, "connect.manage", c.establishmentId);
  if (!to.length) return 0;
  const name = APPS.find((a) => a.provider === c.provider)?.name ?? CONNECTORS.find((x) => x.provider === c.provider)?.name ?? c.provider;
  let where = "";
  if (c.establishmentId) {
    const [e] = await tx.select({ name: schema.establishments.name }).from(schema.establishments).where(eq(schema.establishments.id, c.establishmentId));
    if (e) where = ` (${e.name})`;
  }
  await dispatchNotification(tx, c.organizationId, to, { category: "connexions", kind: "connexion_perdue", title: `${name}${where} ne répond plus`, body: `${message.slice(0, 300)} Reconnectez-le depuis Intégrations.`, href: "/connect" });
  return to.length;
}

