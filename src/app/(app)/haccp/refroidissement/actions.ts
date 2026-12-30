"use server";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  addCoolingPoint,
  archiveCoolingMethod,
  cancelCoolingPoint,
  finishCooling,
  saveCoolingMethod,
  startCooling,
} from "@/lib/services/haccp/haccp-cooling";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp-refroidissement]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

async function run(
  perm: "haccp.record" | "haccp.manage",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message };
}

export async function startCoolingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    return uneSeuleFois(f, ctx.userId, async () => {
      const methodId = str(f, "methodId");
      const r = await startCooling(ctx, {
        establishmentId: str(f, "establishmentId"),
        productLabel: str(f, "productLabel"),
        methodId: methodId.startsWith("type:") ? null : methodId,
        method: methodId.startsWith("type:") ? (methodId.slice(5) as "cellule") : null,
        quantityKg: str(f, "quantityKg"),
        container: str(f, "container"),
        temperature: str(f, "temperature"),
        comment: str(f, "comment"),
      });
      return `Refroidissement démarré à ${r.startTemp.replace(".", ",")} °C : ajoutez les points dans « En cours ».${r.warning ? ` ${r.warning}` : ""}`;
    });
  });
}

/** Un seul formulaire pour la mesure en cours : « Ajouter le point » ou « Terminer » (bouton pressé = `intent`). */
export async function coolingMeasureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id"),
    e = str(f, "e");
  if (str(f, "intent") === "fin") {
    const r = await run("haccp.record", async (ctx) => {
      await finishCooling(ctx, {
        id,
        temperature: str(f, "temperature"),
        correctiveAction: str(f, "correctiveAction"),
        // L'étape ou le geste écrit avant « Terminer » était perdu : le formulaire l'envoie sous « note » (C01-188).
        comment: str(f, "note"),
      });
      return "ok";
    });
    if (r.status !== "success") return r;
    redirect(`/haccp/refroidissement?${new URLSearchParams({ ...(e ? { e } : {}), fin: id })}`, RedirectType.replace);
  }
  return run("haccp.record", async (ctx) => {
    const p = await addCoolingPoint(ctx, {
      id,
      temperature: str(f, "temperature"),
      note: str(f, "note"),
      clientRef: str(f, "clientRef"),
    });
    return `Point ajouté : ${p.temperature.replace(".", ",")} °C.`;
  });
}

export async function cancelCoolingPointAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelCoolingPoint(ctx, str(f, "id"), str(f, "reason"));
    return "Mesure annulée (elle reste visible avec le motif).";
  });
}

export async function saveCoolingMethodAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run("haccp.manage", async (ctx) => {
      const id = str(f, "id");
      const autre = await changedByOther(
        ctx,
        { entityType: "cooling_method", entityId: id, action: "cooling_method.update" },
        f,
      );
      if (autre) throw new HaccpError(autre);
      if (!id)
        await refuserHomonyme(ctx, {
          quoi: "methode",
          establishmentId: str(f, "establishmentId"),
          name: str(f, "name"),
        });
      await saveCoolingMethod(ctx, {
        id,
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
        method: str(f, "method") as "cellule",
        equipmentId: str(f, "equipmentId"),
        maxQuantityKg: str(f, "maxQuantityKg"),
        container: str(f, "container"),
        targetTemp: str(f, "targetTemp"),
        maxMinutes: str(f, "maxMinutes"),
        checkEveryMinutes: str(f, "checkEveryMinutes"),
        steps: str(f, "steps"),
      });
      return id ? "Méthode mise à jour." : "Méthode ajoutée.";
    }),
  );
}

export async function archiveCoolingMethodAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const a = str(f, "archived") === "1";
    await archiveCoolingMethod(ctx, str(f, "id"), a);
    return a ? "Méthode retirée de la liste." : "Méthode remise dans la liste.";
  });
}
