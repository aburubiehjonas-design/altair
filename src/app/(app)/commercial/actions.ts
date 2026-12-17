"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  LeadError,
  addActivity,
  attachQuote,
  createLead,
  setStage,
  updateLead,
  type LeadInput,
} from "@/lib/services/marketing/commercial";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof LeadError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[commercial]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => {
  revalidatePath("/commercial", "layout");
  revalidatePath("/devis", "layout");
};

function leadInput(f: FormData): LeadInput {
  // Valeurs brutes du formulaire : le schéma zod du service les valide.
  return raw(f) as LeadInput;
}
function raw(f: FormData): Record<string, string> {
  return {
    establishmentId: str(f, "establishmentId"),
    title: str(f, "title"),
    eventKind: str(f, "eventKind"),
    eventDate: str(f, "eventDate"),
    guests: str(f, "guests"),
    budgetTtc: str(f, "budgetTtc"),
    contactName: str(f, "contactName"),
    company: str(f, "company"),
    email: str(f, "email"),
    phone: str(f, "phone"),
    source: str(f, "source"),
    nextActionOn: str(f, "nextActionOn"),
    nextAction: str(f, "nextAction"),
    notes: str(f, "notes"),
    customerId: str(f, "customerId"),
  };
}

export async function createLeadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  let id: string;
  try {
    id = (await createLead(s.ctx, leadInput(f))).id;
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(`/commercial/${id}`);
}

export async function updateLeadAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await updateLead(s.ctx, str(f, "id"), leadInput(f));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Demande mise à jour." };
}

export async function stageAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await setStage(s.ctx, str(f, "id"), str(f, "stage"), {
      lostReason: str(f, "lostReason") || null,
      note: str(f, "note") || null,
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Étape mise à jour." };
}

export async function activityAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await addActivity(s.ctx, str(f, "id"), {
      kind: str(f, "kind"),
      text: str(f, "text"),
      nextActionOn: str(f, "nextActionOn"),
      nextAction: str(f, "nextAction"),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Ajouté à l'historique." };
}

export async function attachQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await attachQuote(s.ctx, str(f, "id"), str(f, "quoteId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Devis rattaché." };
}
