"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import {
  OrderTemplateError,
  prepareFromTemplate,
  saveOrderTemplate,
  setOrderTemplateActive,
  type OrderTemplateInput,
} from "@/lib/services/purchasing/order-templates";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { changedByOther } from "@/lib/services/core/edit-conflict";

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof OrderTemplateError || e instanceof OrderError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[commandes récurrentes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function saveTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = String(f.get("id") ?? "") || null;
    let saved: string;
    try {
      const other = await changedByOther(
        s.ctx,
        {
          entityType: "order_template",
          entityId: id ?? "",
          action: "order_template.update",
          label: "cette commande récurrente",
        },
        f,
      );
      if (other) return { status: "error", message: other };
      saved = (await saveOrderTemplate(s.ctx, id, JSON.parse(String(f.get("payload") ?? "{}")) as OrderTemplateInput))
        .id;
    } catch (e) {
      return e instanceof SyntaxError
        ? { status: "error", message: "Le formulaire n'a pas pu être lu : rechargez la page, puis recommencez." }
        : toError(e);
    }
    revalidatePath("/achats/commandes/recurrentes");
    redirect(`/achats/commandes/recurrentes/${saved}?ok=1&n=${Date.now().toString(36)}`);
  });
}

export async function prepareTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string, skipped: number;
    try {
      ({ id, skipped } = await prepareFromTemplate(s.ctx, String(f.get("id") ?? "")));
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/achats", "layout");
    redirect(`/achats/commandes/${id}${skipped ? `?retires=${skipped}` : ""}`);
  });
}

export async function toggleTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const active = f.get("active") === "1";
  try {
    await setOrderTemplateActive(s.ctx, String(f.get("id") ?? ""), active);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats/commandes/recurrentes", "layout");
  return {
    status: "success",
    message: active
      ? "Commande récurrente réactivée."
      : "Commande récurrente en pause : plus de brouillon automatique.",
  };
}
