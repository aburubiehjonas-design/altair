"use server";
/** Réseaux sociaux, lot 4 du Marketing complet (v0.699) : réponses aux commentaires, recopie, comptes comparés. */
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SocialError } from "@/lib/services/marketing/social-commun";
import {
  copyPostToEstablishments,
  replyToPostComment,
  saveCompetitors,
  setCommentAside,
} from "@/lib/services/marketing/social-engagement";
import type { FormState } from "@/components/ui/action-form";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof SocialError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[réseaux sociaux]", e);
  return { status: "error", message: "Erreur technique : rien n'a été envoyé. Réessayez dans un instant." };
}
function refresh() {
  for (const p of ["/reseaux-sociaux", "/instagram", "/facebook"]) revalidatePath(p, "layout");
}

export async function replyCommentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await replyToPostComment(s.ctx, {
      postId: str(f, "postId"),
      network: str(f, "network"),
      commentId: str(f, "commentId"),
      message: str(f, "message"),
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Réponse publiée sous le commentaire." };
}

/** « Pas besoin de répondre », et son retour. */
export async function commentAsideAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const aside = str(f, "aside") === "1";
  try {
    await setCommentAside(s.ctx, {
      postId: str(f, "postId"),
      network: str(f, "network"),
      commentId: str(f, "commentId"),
      aside,
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: aside ? "Commentaire mis de côté." : "Commentaire remis à répondre." };
}

export async function copyPostAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    const r = await copyPostToEstablishments(s.ctx, {
      postId: str(f, "postId"),
      establishmentIds: f.getAll("establishmentId").map(String),
    });
    refresh();
    const n = r.created;
    return {
      status: "success",
      message:
        n === 0
          ? "Déjà recopiée vers ces établissements."
          : `${n} copie${n > 1 ? "s" : ""} à valider par ${n > 1 ? "chaque établissement" : "l'établissement"}${r.skipped ? ` (${r.skipped} déjà faite${r.skipped > 1 ? "s" : ""})` : ""}.${r.closed.length ? ` Noté fermé ce jour-là : ${r.closed.join(", ")}. Changez la date de la copie si besoin.` : ""}`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function saveCompetitorsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const autre = await changedByOther(
    s.ctx,
    {
      entityType: "establishment",
      entityId: str(f, "establishmentId"),
      action: "social.competitors_save",
      label: "cette liste",
    },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    const ok = await saveCompetitors(s.ctx, str(f, "establishmentId"), str(f, "competitors"));
    refresh();
    return {
      status: "success",
      message: ok.length ? `${ok.length} compte${ok.length > 1 ? "s" : ""} à comparer.` : "Liste vidée.",
    };
  } catch (e) {
    return fail(e);
  }
}
