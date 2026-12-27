import { after } from "next/server";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { withoutTenant } from "@/lib/db/tenant";

/** Envoie les e-mails en file juste après la réponse (la page ne patiente pas pour Gmail), par lots de 50, 10 lots au plus. */
export function deliverAfterResponse(organizationId: string) {
  // Tâche système pour une organisation donnée (parfois la boîte de la plateforme) : hors isolation de la requête (ADR-180).
  after(() =>
    withoutTenant(async () => {
      for (let i = 0; i < 10; i++) if ((await deliverOutbox(organizationId)).sent < 50) break;
    }),
  );
}
