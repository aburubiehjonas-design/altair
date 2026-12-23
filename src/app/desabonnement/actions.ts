"use server";
import { stopTracking, unsubscribe, unsubscribeInfo } from "@/lib/services/marketing/marketing";
import { asText } from "@/lib/web/action-args";

export async function unsubscribeInfoAction(token: string) {
  token = asText(token);
  try {
    return await unsubscribeInfo(String(token));
  } catch {
    return null;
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
