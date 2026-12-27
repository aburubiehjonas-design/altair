"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { OrderError } from "@/lib/services/purchasing/orders-commun";
import { assertDeliveryDate } from "@/lib/services/purchasing/orders-lecture";
import {
  addGroupEstablishment,
  cancelOrderGroup,
  confirmOrderGroup,
  rescheduleOrderGroup,
  createOrderGroup,
  getOrderGroup,
  sendOrderGroup,
  setOrderGroupDate,
} from "@/lib/services/purchasing/order-groups";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof OrderError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[commandes groupées]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const refresh = () => {
  revalidatePath("/achats/commandes-groupees", "layout");
  revalidatePath("/achats/commandes", "layout");
};

export async function createGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string;
    try {
      // Comme un bon simple (AC-05) : pas de date passée ni de jour où le fournisseur ne livre pas.
      await assertDeliveryDate(s.ctx, str(f, "supplierId"), str(f, "expectedDate"));
      id = (
        await createOrderGroup(s.ctx, {
          supplierId: str(f, "supplierId"),
          expectedDate: str(f, "expectedDate"),
          comment: str(f, "comment"),
          establishmentIds: f.getAll("establishment").map(String),
        })
      ).id;
    } catch (e) {
      return fail(e);
    }
    refresh();
    redirect(`/achats/commandes-groupees/${id}`);
  });
}

export async function addEstablishmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await addGroupEstablishment(s.ctx, str(f, "id"), str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Établissement ajouté : relisez son bon." };
}

export async function sendGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let n: string;
    try {
      const { group, orders } = await getOrderGroup(s.ctx, str(f, "id"));
      // Brouillon préparé il y a quelques jours : sa date a pu passer. Un envoi interrompu, lui, doit pouvoir finir.
      if (orders.every((o) => o.order.status === "draft"))
        await assertDeliveryDate(s.ctx, group.supplierId, group.expectedDate);
      n = await sendOrderGroup(s.ctx, str(f, "id"), todayParis());
    } catch (e) {
      return fail(e);
    }
    refresh();
    return {
      status: "success",
      message: `Commande groupée ${n} validée : transmettez-la au fournisseur avec l'e-mail prérempli.`,
    };
  });
}

export async function setGroupDateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    const { group } = await getOrderGroup(s.ctx, str(f, "id"));
    await assertDeliveryDate(s.ctx, group.supplierId, str(f, "expectedDate"));
    await setOrderGroupDate(s.ctx, str(f, "id"), str(f, "expectedDate"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Date de livraison changée sur tous les bons." };
}

/** Le fournisseur livre un autre jour : tous les bons encore attendus changent, rien ne lui est envoyé. */
export async function rescheduleGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let n: number;
  try {
    n = await rescheduleOrderGroup(s.ctx, str(f, "id"), str(f, "expectedDate"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: `Jour de livraison changé sur ${pluriel(n, "bon")}. Aucun message n'est parti au fournisseur.`,
  };
}

export async function confirmGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let n: number;
  try {
    n = await confirmOrderGroup(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: `${pluriel(n, "bon confirmé", "bons confirmés")} par le fournisseur.` };
}

export async function cancelGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let kept = 0;
  try {
    kept = await cancelOrderGroup(s.ctx, str(f, "id"), todayParis());
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: kept
      ? `Brouillons supprimés. ${pluriel(kept, "bon déjà envoyé reste actif", "bons déjà envoyés restent actifs")} : annulez-les depuis leur page si besoin.`
      : "Commande groupée annulée : ses brouillons sont supprimés.",
  };
}
