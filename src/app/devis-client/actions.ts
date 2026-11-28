"use server";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requestMeta } from "@/lib/auth/session";
import { QuoteError, answerQuote, publicQuoteView } from "@/lib/services/quotes";
import { todayParis } from "@/lib/web/scope";
import { deliverAfterResponse } from "@/lib/web/mail-after";

export type AnswerState = { status: "idle" | "success" | "error"; message: string | null; accepted?: boolean };

async function origin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export async function quoteInfoAction(token: string) {
  try { return await publicQuoteView(String(token), todayParis()); } catch { return null; }
}

export async function answerAction(token: string, _p: AnswerState, f: FormData): Promise<AnswerState> {
  const accept = f.get("decision") === "accept";
  try {
    const r = await answerQuote(String(token), { accept, name: String(f.get("name") ?? ""), consent: f.get("consent") === "on", note: String(f.get("note") ?? "") }, await requestMeta(), todayParis(), await origin());
    deliverAfterResponse(r.organizationId);
    return { status: "success", accepted: r.accepted, message: r.accepted ? "Merci ! Votre accord est enregistré. Le restaurant revient vers vous pour la suite (acompte, détails)." : "Votre réponse est enregistrée. Merci de nous avoir consultés." };
  } catch (e) {
    if (e instanceof QuoteError) return { status: "error", message: e.message };
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    console.error("[devis-client]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
}
