"use server";
/** Xiaohongshu (v0.791) : relier, préparer, valider, noter comme publiée, recopier les chiffres. Rien n'est envoyé à Xiaohongshu. */
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import {
  approveXhsPost,
  cancelXhsPost,
  markXhsPublished,
  markXhsScheduledThere,
  reopenXhsPost,
  restoreXhsPost,
  saveXhsPost,
  saveXhsStats,
  snoozeXhsPost,
  xhsCommentsSeen,
  type XhsPostInput,
} from "@/lib/services/marketing/xiaohongshu-publications";
import {
  linkXhsAccount,
  saveXhsSettings,
  unlinkXhsAccount,
  type XhsSettings,
} from "@/lib/services/marketing/xiaohongshu";
import { casesChangees, champsInchanges } from "@/lib/web/saisie-fusion";
import { asForm, asText } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** `conflit` : la publication a été réécrite par quelqu'un d'autre pendant la saisie. */
type XhsState = FormState & { conflit?: boolean };

async function run(work: (s: Awaited<ReturnType<typeof requirePage>>) => Promise<string>): Promise<XhsState> {
  const s = await requirePage("marketing.manage");
  try {
    const message = await work(s);
    revalidatePath("/xiaohongshu", "layout");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof DomainError || e instanceof PermissionDeniedError)
      return {
        status: "error",
        message: e.message,
        ...(e instanceof DomainError && e.code === "conflit" ? { conflit: true } : {}),
      };
    console.error("[xiaohongshu]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function linkXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const r = await run(async (s) => {
    await linkXhsAccount(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      profile: str(f, "profile"),
    });
    return "Compte Xiaohongshu relié.";
  });
  revalidatePath("/administration/connexions");
  return r;
}
export async function unlinkXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const r = await run(async (s) => {
    await unlinkXhsAccount(s.ctx, str(f, "establishmentId"));
    return "Compte Xiaohongshu délié.";
  });
  revalidatePath("/administration/connexions");
  return r;
}

export async function saveXhsPostAction(input: XhsPostInput): Promise<XhsState> {
  return run(async (s) => {
    await saveXhsPost(s.ctx, input);
    return "Publication programmée.";
  });
}
export async function approveXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    await approveXhsPost(s.ctx, str(f, "id"), undefined, undefined, str(f, "vue"));
    return "Validée.";
  });
}
export async function cancelXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    await cancelXhsPost(s.ctx, str(f, "id"));
    return "Publication annulée.";
  });
}
export async function restoreXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    const p = await restoreXhsPost(s.ctx, str(f, "id"));
    // Déjà programmée là-bas avant l'annulation, elle serait publiée deux fois (C04-403).
    return p.approvedBy
      ? "Publication remise, à publier. Si elle est encore programmée sur Xiaohongshu, notez-le dans « Publier »."
      : "Publication remise : validez-la.";
  });
}
export async function reopenXhsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    await reopenXhsPost(s.ctx, str(f, "id"));
    return "Remise à publier.";
  });
}
export async function xhsDoneAction(
  id: string,
  what: "publiee" | "programmee" | "plus_tard" | "pas_parue",
): Promise<FormState> {
  id = asText(id);
  return run(async (s) => {
    if (what === "publiee") {
      const { remindComments } = await markXhsPublished(s.ctx, id);
      return remindComments
        ? "Bravo, c'est noté. ALTAIR vous rappellera de regarder les commentaires."
        : "Bravo, c'est noté. Pensez à regarder les commentaires : leurs rappels sont coupés.";
    }
    if (what === "programmee") {
      await markXhsScheduledThere(s.ctx, id);
      return "C'est noté. Xiaohongshu la publiera seul à l'heure prévue.";
    }
    if (what === "pas_parue") {
      await reopenXhsPost(s.ctx, id);
      return "Remise à publier : elle vous attend dans la liste.";
    }
    await snoozeXhsPost(s.ctx, id);
    return "D'accord, nouveau rappel dans une heure.";
  });
}
export async function xhsSeenAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    await xhsCommentsSeen(s.ctx, str(f, "id"));
    return "C'est noté.";
  });
}
export async function saveXhsStatsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    await saveXhsStats(s.ctx, str(f, "id"), {
      views: str(f, "views"),
      likes: str(f, "likes"),
      saves: str(f, "saves"),
      comments: str(f, "comments"),
    });
    return "Chiffres enregistrés.";
  });
}
/** Cases à cocher : `keys` dit lesquelles sont dans le formulaire (une case décochée n'est pas envoyée par le navigateur). */
export async function saveXhsSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (s) => {
    // Une case que la personne n'a pas touchée garde ce qu'un collègue vient d'y mettre (C11-140).
    const same = champsInchanges(f);
    const input: Record<string, boolean> = {};
    for (const k of str(f, "keys").split(",")) if (k && !same.has(k)) input[k] = f.get(k) === "on";
    // Le réglage des jours n'est pas sur tous les écrans : absent, il ne bouge pas.
    const joursChanges = casesChangees(f, "weekdays");
    const rhythm = f.has("autoTime")
      ? {
          weekdays: joursChanges?.length === 0 ? undefined : f.getAll("weekdays").map(Number),
          changedWeekdays: joursChanges?.map(Number),
          time: same.has("autoTime") ? undefined : str(f, "autoTime"),
        }
      : undefined;
    await saveXhsSettings(s.ctx, str(f, "establishmentId"), input as XhsSettings, undefined, undefined, rhythm);
    return "Enregistré.";
  });
}
