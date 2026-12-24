"use server";
import { stopTracking, unsubscribe, unsubscribeInfo } from "@/lib/services/marketing/marketing";
import { asText } from "@/lib/web/action-args";

export async function unsubscribeInfoAction(token: string) {
  token = asText(token);
  try {
    return await unsubscribeInfo(String(token));
  } catch (e) {
    // Panne chez nous : « réessayez », jamais « ce lien n'est pas valable » à quelqu'un qui veut se désabonner (C04-109).
    console.error("[lien de desabonnement]", e);
    return "erreur" as const;
  }
}
export async function unsubscribeAction(token: string): Promise<boolean> {
  token = asText(token);
  try {
    return await unsubscribe(String(token));
  } catch (e) {
    console.error("[desabonnement]", e);
    return false;
  }
}
export async function stopTrackingAction(token: string): Promise<boolean> {
  token = asText(token);
  try {
    return await stopTracking(String(token));
  } catch (e) {
    console.error("[arret mesure]", e);
    return false;
  }
}
