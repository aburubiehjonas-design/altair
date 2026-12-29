"use server";
import { ZodError } from "zod";
import { PriceRequestError } from "@/lib/services/purchasing/price-requests-commun";
import { answerPriceRequest, publicPriceRequest } from "@/lib/services/purchasing/price-requests-reponses";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { estRefus } from "@/lib/errors";
import { asForm, asText } from "@/lib/web/action-args";

export type AnswerState = { status: "idle" | "success" | "error"; message: string | null };

export async function priceRequestInfoAction(token: string) {
  token = asText(token);
  try {
    return await publicPriceRequest(String(token));
  } catch (e) {
    // Panne : la page propose de réessayer, au lieu d'annoncer un lien qui ne marche plus (C12-089).
    if (!estRefus(e)) throw e;
    return null;
  }
}

/** Réponse du fournisseur : price:<ligne> = prix HT par unité (vide = ne peut pas fournir). */
export async function answerAction(token: string, _p: AnswerState, f: FormData): Promise<AnswerState> {
  f = asForm(f);
  token = asText(token);
  const prices = Object.fromEntries(
    [...f.keys()].filter((k) => k.startsWith("price:")).map((k) => [k.slice(6), String(f.get(k) ?? "")]),
  );
  try {
    const r = await answerPriceRequest(String(token), {
      name: String(f.get("name") ?? ""),
      note: String(f.get("note") ?? ""),
      prices,
    });
    deliverAfterResponse(r.organizationId);
    return {
      status: "success",
      message: `Merci ! Votre réponse est enregistrée (${r.priced} prix). Vous pouvez la modifier avec ce même lien tant que la demande est ouverte.`,
    };
  } catch (e) {
    if (e instanceof PriceRequestError) return { status: "error", message: e.message };
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    console.error("[demande-de-prix]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
}
