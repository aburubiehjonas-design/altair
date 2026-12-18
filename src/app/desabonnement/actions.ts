"use server";
import { stopTracking, unsubscribe, unsubscribeInfo } from "@/lib/services/marketing/marketing";

export async function unsubscribeInfoAction(token: string) {
  try {
    return await unsubscribeInfo(String(token));
  } catch {
    return null;
  }
}
export async function unsubscribeAction(token: string): Promise<boolean> {
  try {
    return await unsubscribe(String(token));
  } catch (e) {
    console.error("[desabonnement]", e);
    return false;
  }
}
export async function stopTrackingAction(token: string): Promise<boolean> {
  try {
    return await stopTracking(String(token));
  } catch (e) {
    console.error("[arret mesure]", e);
    return false;
  }
}
