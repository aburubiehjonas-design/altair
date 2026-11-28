import { after } from "next/server";
import { deliverOutbox } from "@/lib/services/mail";

/** Envoie les e-mails en file juste après la réponse (la page ne patiente pas pour Gmail), par lots de 50, 10 lots au plus. */
export function deliverAfterResponse(organizationId: string) {
  after(async () => {
    for (let i = 0; i < 10; i++) if ((await deliverOutbox(organizationId)).sent < 50) break;
  });
}
