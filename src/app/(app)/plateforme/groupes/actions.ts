"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import {
  addGroupManager,
  createEstablishmentGroup,
  deleteEstablishmentGroup,
  removeGroupManager,
  renameEstablishmentGroup,
  setEstablishmentInGroup,
  setGroupEstablishments,
} from "@/lib/services/account/establishment-groups";
import {
  createGroupPriceListInbox,
  disableGroupPriceListInbox,
  PriceListInboxError,
} from "@/lib/services/purchasing/price-list-inbox";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";
import { adminCodeError } from "../admin-code";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

/** Groupes d'établissements (v0.343) : super-administrateur seulement, droit relu en base à chaque action. */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  console.error("[plateforme, groupes]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}
async function origin() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
const refresh = () => {
  revalidatePath("/plateforme/groupes", "layout");
};

export async function createGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    let id: string;
    try {
      id = (await createEstablishmentGroup(a.userId, str(f, "name"), a.meta)).id;
    } catch (e) {
      return fail(e);
    }
    refresh();
    redirect(`/plateforme/groupes/${id}`);
  });
}

export async function renameGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await renameEstablishmentGroup(a.userId, str(f, "groupId"), str(f, "name"), a.meta);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Nom enregistré." };
}

export async function setGroupEstablishmentsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  let n: number;
  try {
    n = (
      await setGroupEstablishments(a.userId, str(f, "groupId"), f.getAll("establishmentIds").map(String), {
        ...a.meta,
        demande: str(f, "demande"),
        onMailQueued: deliverAfterResponse,
        seen: f.getAll("seen").map(String),
      })
    ).length;
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: `${n} établissement${n > 1 ? "s" : ""} dans le groupe. Les accès des gérants sont à jour.`,
  };
}

export async function addGroupManagerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    const refused = await adminCodeError(a.userId, f, a.meta);
    if (refused) return refused;
    try {
      const r = await addGroupManager(
        a.userId,
        str(f, "groupId"),
        { name: str(f, "name"), email: str(f, "email") },
        { ...a.meta, demande: str(f, "demande"), onMailQueued: deliverAfterResponse },
      );
      refresh();
      if (!r.token)
        return {
          status: "success",
          message: r.notOpened.length
            ? `Gérant ajouté, avec son mot de passe habituel. Il ne voit pas ${r.notOpened.join(", ")} : son accès y est géré par le restaurant, qui doit l'élargir.`
            : "Gérant ajouté. Il se connecte avec son mot de passe habituel et voit maintenant tous les établissements du groupe.",
        };
      if (r.emailed) deliverAfterResponse(r.organizationId);
      return {
        status: "success",
        message: r.emailed
          ? "Invitation envoyée par e-mail. Vous pouvez aussi lui transmettre ce lien :"
          : "Gérant ajouté. Transmettez-lui ce lien pour choisir son mot de passe :",
        link: `${await origin()}/bienvenue#jeton=${r.token}`,
        linkLabel: "Lien à transmettre (valable 7 jours, une seule utilisation) :",
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function removeGroupManagerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await removeGroupManager(a.userId, str(f, "groupId"), str(f, "userId"), a.meta);
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Gérant retiré : ses accès venus de ce groupe sont fermés." };
}

export async function deleteGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await deleteEstablishmentGroup(a.userId, str(f, "groupId"), a.meta);
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/plateforme/groupes");
}

/** Fiche d'un client (AD-18) : ajouter un établissement à un groupe, ou l'en retirer, en un geste. */
async function establishmentGroup(f: FormData, inGroup: boolean): Promise<FormState> {
  const a = await admin();
  if (inGroup) {
    const refused = await adminCodeError(a.userId, f, a.meta);
    if (refused) return refused;
  }
  try {
    await setEstablishmentInGroup(a.userId, str(f, "groupId"), str(f, "establishmentId"), inGroup, {
      ...a.meta,
      demande: str(f, "demande"),
      onMailQueued: deliverAfterResponse,
    });
  } catch (e) {
    return fail(e);
  }
  refresh();
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: inGroup ? "Ajouté au groupe." : "Retiré du groupe." };
}
export async function addEstablishmentToGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return establishmentGroup(f, true);
}
export async function removeEstablishmentFromGroupAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return establishmentGroup(f, false);
}

/** Adresse de réception des mercuriales du groupe (v0.694). */
export async function createGroupPriceListInboxAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await createGroupPriceListInbox(a.userId, str(f, "groupId"));
  } catch (e) {
    if (e instanceof PriceListInboxError) return { status: "error", message: e.message };
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Adresse créée : donnez-la aux fournisseurs du groupe." };
}

export async function disableGroupPriceListInboxAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await disableGroupPriceListInbox(a.userId, str(f, "groupId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Adresse désactivée : les mercuriales qui y arrivent ne sont plus lues." };
}
