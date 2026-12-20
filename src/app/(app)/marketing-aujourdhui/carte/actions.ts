"use server";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import type { FormState } from "@/components/ui/action-form";
import { canStampCards, isCode } from "@/lib/services/marketing/loyalty-cards";

/**
 * Marketing › Scanner une carte (v0.650.3) : ouvre la carte de fidélité lue ou tapée. Le droit « Marketing » (modifier)
 * suffit, sans accès aux fiches clients.
 */
export async function openLoyaltyCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage();
  if (!canStampCards(s.ctx)) return { status: "error", message: "Votre accès ne permet pas de tamponner les cartes." };
  const code = String(f.get("code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!isCode(code)) return { status: "error", message: "Numéro de carte incomplet." };
  redirect(`/carte/${code}`);
}
