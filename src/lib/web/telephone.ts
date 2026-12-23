import { headers } from "next/headers";

/** La page est demandée par un téléphone : elle peut n'envoyer que sa version en fiches, sans le grand tableau. */
export async function estTelephone(): Promise<boolean> {
  return /iPhone|iPod|Android.*Mobile|Windows Phone/i.test((await headers()).get("user-agent") ?? "");
}
