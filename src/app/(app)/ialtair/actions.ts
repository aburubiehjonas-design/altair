"use server";
import { revalidatePath } from "next/cache";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { guidesOf } from "@/lib/help/access";
import { viewOf } from "@/lib/modules/packs";
import { searchPages } from "@/lib/search/pages";
import { demander, supprimerConversation } from "@/lib/services/steering/ialtair-conversations";
import { type Vue } from "@/lib/services/steering/ialtair";
import { asForm } from "@/lib/web/action-args";
import type { FormState } from "@/components/ui/action-form";
import { menuCategories } from "../menu-categories";

function erreur(e: unknown): FormState {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[ialtair]", e);
  return { status: "error", message: "Erreur technique : votre question est gardée. Réessayez dans un instant." };
}

/** Pose une question. Lecture seule : seul l'historique de la personne est écrit. */
export async function demanderAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    // Un bouton d'exemple porte sa question ; il passe avant le texte écrit dans le champ.
    const question = f.getAll("question").filter((x): x is string => typeof x === "string" && x.trim() !== "");
    const conversationId = String(f.get("conversation") ?? "") || null;
    const menu = await menuCategories(s);
    const vue: Vue = {
      view: viewOf(s.org),
      isDemo: s.org.isDemo,
      chercherPages: (q) =>
        (searchPages(menu, q, (p) => hasPermission(s.ctx, p as Parameters<typeof hasPermission>[1]))?.items ?? []).map(
          (i) => ({ href: i.href, label: i.title }),
        ),
      guides: () => guidesOf(s),
    };
    let id: string;
    try {
      ({ conversationId: id } = await demander(s.ctx, { question: question.at(-1) ?? "", conversationId }, vue));
    } catch (e) {
      return erreur(e);
    }
    revalidatePath("/ialtair");
    if (id === conversationId) return { status: "success", message: null };
    redirect(`/ialtair?c=${id}`);
  });
}

export async function supprimerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    await supprimerConversation(s.ctx, String(f.get("conversation") ?? ""));
  } catch (e) {
    return erreur(e);
  }
  revalidatePath("/ialtair");
  redirect("/ialtair?effacee=1");
}
