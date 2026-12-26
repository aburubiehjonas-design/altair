"use server";
import { deLieu } from "@/lib/format/lieu";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { canAccessEstablishment } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { canStampCards, publicCard, isCode } from "@/lib/services/marketing/loyalty-cards";
import { cardCodeFromQr } from "@/lib/loyalty/card-qr";
import { todayParis } from "@/lib/web/scope";
import { asForm } from "@/lib/web/action-args";

/**
 * Marketing › Scanner une carte (v0.654.2) : ouvre la carte de fidélité lue ou tapée. Le droit « Marketing » (modifier)
 * suffit, sans accès aux fiches clients.
 */
export async function openLoyaltyCardAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  if (!canStampCards(s.ctx)) return { status: "error", message: "Votre accès ne permet pas de tamponner les cartes." };
  // Lien complet de la carte collé ou tapé (audit Marketing 23/12) : on en reprend le numéro.
  const typed = String(f.get("code") ?? "");
  const code = cardCodeFromQr(typed) ?? typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!isCode(code)) return { status: "error", message: "Numéro de carte incomplet." };
  // Numéro mal tapé : le message s'affiche ici, au lieu d'envoyer le personnel sur la page publique sans retour (C04-026).
  const card = await publicCard(code, todayParis());
  if (!card) return { status: "error", message: "Aucune carte à ce numéro : vérifiez les caractères." };
  if (card.organizationId !== s.ctx.organizationId)
    return { status: "error", message: "Cette carte vient d'un autre restaurant." };
  // Même société, mais un restaurant que ce membre ne gère pas : le dire ici, le tampon serait refusé (C11-073).
  if (!canAccessEstablishment(s.ctx, card.establishmentId))
    return {
      status: "error",
      message: `Cette carte est celle ${deLieu(card.establishment)} : vous n'y avez pas accès.`,
    };
  redirect(`/carte/${code}`);
}
