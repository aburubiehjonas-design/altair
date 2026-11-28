import { after } from "next/server";
import { deliverOutbox } from "@/lib/services/mail";

/** Envoie les e-mails en file juste après la réponse (la page ne patiente pas pour Gmail). */
export function deliverAfterResponse(organizationId: string) {
  after(async () => { await deliverOutbox(organizationId); });
}
