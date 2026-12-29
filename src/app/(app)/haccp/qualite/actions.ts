"use server";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type Permission } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { QualityError, cancelDishCheck, recordDishCheck, setDishTarget } from "@/lib/services/compliance/dish-quality";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { VERDICT_LABEL, deltaText } from "@/lib/quality/dish";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

async function run(
  perm: Permission,
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof QualityError || e instanceof HaccpError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[qualite]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/haccp/qualite");
  return { status: "success", message };
}

export async function recordDishCheckAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    return uneSeuleFois(f, ctx.userId, async () => {
      const file = f.get("photo");
      const photo = file instanceof File && file.size > 0 ? await octetsRecus(file) : null;
      const r = await recordDishCheck(
        ctx,
        {
          establishmentId: str(f, "establishmentId"),
          recipeId: str(f, "recipeId"),
          weightG: str(f, "weightG"),
          platingOk: str(f, "platingOk") as "oui",
          temperatureOk: str(f, "temperatureOk") as "",
          comment: str(f, "comment"),
        },
        photo,
      );
      const weight =
        r.verdict === "non_pese" || r.verdict === "sans_cible"
          ? VERDICT_LABEL[r.verdict]
          : `${VERDICT_LABEL[r.verdict]} : ${deltaText(r.deltaG, r.deltaPermille)}`;
      return `${r.recipeName} : ${r.conform ? "conforme" : "NON CONFORME"} · ${weight}.`;
    });
  });
}

export async function setDishTargetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("recipes.manage", async (ctx) => {
    await setDishTarget(
      ctx,
      {
        recipeId: str(f, "recipeId"),
        portionWeightG: str(f, "portionWeightG"),
        tolerancePct: str(f, "tolerancePct"),
        platingStandard: str(f, "platingStandard"),
      },
      undefined,
      champsInchanges(f),
    );
    return "Cible du plat enregistrée.";
  });
}

export async function cancelDishCheckAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelDishCheck(ctx, str(f, "id"), str(f, "reason"));
    return "Contrôle annulé (il reste visible avec le motif).";
  });
}
