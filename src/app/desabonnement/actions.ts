"use server";
import { unsubscribe, unsubscribeInfo } from "@/lib/services/marketing/marketing";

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
