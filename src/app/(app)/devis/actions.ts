"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { QuoteError, createQuote, duplicateQuote, linkReservation, sendQuote, setDepositReceived, setQuoteStatus, updateQuote, type QuoteInput } from "@/lib/services/quotes";
import type { QuoteStatus } from "@/lib/quotes/rules";
import { attachQuote } from "@/lib/services/commercial";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function origin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof QuoteError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  if (e instanceof SyntaxError) return { status: "error", message: "Formulaire illisible : rechargez la page." };
  console.error("[devis]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/devis", "layout");

export async function saveQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  const id = str(f, "id");
  let target: string;
  try {
    const input = JSON.parse(str(f, "payload")) as QuoteInput;
    if (id) { await updateQuote(s.ctx, id, input); target = id; }
    else {
      target = (await createQuote(s.ctx, input, todayParis())).id;
      // Devis créé depuis une demande commerciale : rattaché à la demande.
      const leadId = str(f, "leadId");
      if (leadId) await attachQuote(s.ctx, leadId, target).catch((e) => console.error("[devis] rattachement à la demande", e));
    }
  } catch (e) { return fail(e); }
  refresh();
  revalidatePath("/commercial", "layout");
  redirect(`/devis/${target}`);
}

export async function sendQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    const r = await sendQuote(s.ctx, str(f, "id"), await origin(), { email: str(f, "email") === "1" });
    if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
    refresh();
    return { status: "success", message: r.emailed ? "Devis envoyé par e-mail au client." : "Devis marqué envoyé : transmettez ce lien au client.", link: r.link, linkLabel: "Lien personnel du client (lecture, PDF, accord en ligne) :" };
  } catch (e) { return fail(e); }
}

export async function statusAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try { await setQuoteStatus(s.ctx, str(f, "id"), str(f, "to") as QuoteStatus, { name: str(f, "name"), reason: str(f, "reason") }); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Statut mis à jour." };
}

export async function depositAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try { await setDepositReceived(s.ctx, str(f, "id"), str(f, "on") || null); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: str(f, "on") ? "Acompte noté reçu." : "Acompte remis en attente." };
}

export async function duplicateAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  let id: string;
  try { id = (await duplicateQuote(s.ctx, str(f, "id"), todayParis())).id; } catch (e) { return fail(e); }
  refresh();
  redirect(`/devis/${id}/modifier`);
}

export async function linkReservationAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try { await linkReservation(s.ctx, str(f, "id"), str(f, "reservationId") || null); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Réservation liée." };
}
