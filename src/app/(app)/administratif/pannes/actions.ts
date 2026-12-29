"use server";
import { closedVisitNote } from "@/lib/services/administratif/administratif-fermetures";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import {
  addStarterEquipment,
  saveEquipment,
  setEquipmentArchived,
  type EquipmentInput,
} from "@/lib/services/haccp/haccp-materiel";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { planEquipmentVisit } from "@/lib/services/compliance/maintenance-passages";
import { dayWords } from "@/lib/maintenance/passage";
import { COMMON_EQUIPMENT } from "@/lib/maintenance/starter";
import type { FormState } from "@/components/ui/action-form";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

function refus(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[équipement]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Équipement sans relevé de température (hotte, four, lave-vaisselle…), le même que dans HACCP › Équipements. */
export async function addEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await saveEquipment(s.ctx, null, {
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
        kind: str(f, "kind") as EquipmentInput["kind"],
        location: str(f, "location"),
        tempTracked: false,
      });
    } catch (e) {
      return refus(e);
    }
    revalidatePath("/administratif", "layout");
    return { status: "success", message: "Équipement ajouté." };
  });
}

/** Équipements courants cochés dans un restaurant neuf : tous ajoutés, ou aucun (C06-190). */
export async function addCommonEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  const codes = f.getAll("common").map(String);
  const picked = COMMON_EQUIPMENT.filter((c) => codes.includes(c.code));
  if (!picked.length) return { status: "error", message: "Cochez au moins un équipement." };
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await addStarterEquipment(
        s.ctx,
        str(f, "establishmentId"),
        picked.map(({ code, name, location }) => ({ kind: code, name, location })),
      );
    } catch (e) {
      return refus(e);
    }
    revalidatePath("/administratif", "layout");
    return { status: "success", message: `${pluriel(picked.length, "équipement ajouté", "équipements ajoutés")}.` };
  });
}

/** Fiche d'entretien d'un équipement : périodicité, dépanneur, garantie. */
export async function saveSheetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("maintenance.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "equipment", entityId: str(f, "id"), action: ["equipment.details", "equipment.update"] },
      f,
    );
    if (other) return { status: "error", message: other };
    await saveEquipmentDetails(s.ctx, str(f, "id"), {
      serviceEveryMonths: str(f, "serviceEveryMonths"),
      servicePartner: str(f, "servicePartner"),
      servicePhone: str(f, "servicePhone"),
      installedOn: str(f, "installedOn"),
      warrantyUntil: str(f, "warrantyUntil"),
      brand: str(f, "brand"),
      model: str(f, "model"),
      serialNumber: str(f, "serialNumber"),
      purchasePriceHt: str(f, "purchasePriceHt"),
      ...(f.has("name") ? { name: str(f, "name"), location: str(f, "location") } : {}),
    });
  } catch (e) {
    return refus(e);
  }
  revalidatePath("/administratif", "layout");
  return { status: "success", message: "Fiche enregistrée." };
}

/** Rendez-vous d'entretien pris, déplacé ou annulé : l'accueil cesse de demander d'appeler (C06-212). */
export async function planVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("maintenance.manage");
  const off = str(f, "off") === "1",
    on = str(f, "visitOn");
  try {
    await planEquipmentVisit(s.ctx, str(f, "id"), off ? null : on);
  } catch (e) {
    return refus(e);
  }
  revalidatePath("/administratif", "layout");
  if (off) return { status: "success", message: "Rendez-vous annulé." };
  const closed = await closedVisitNote(s.ctx, "equipment", str(f, "id"), on);
  return { status: "success", message: `Rendez-vous noté pour le ${dayWords(on)}.${closed}` };
}

/** Équipement vendu, remplacé ou ajouté par erreur : retiré du suivi, son historique reste (C06-078). */
export async function retireEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  const retired = str(f, "archived") === "1";
  try {
    await setEquipmentArchived(s.ctx, str(f, "id"), retired);
  } catch (e) {
    return refus(e);
  }
  revalidatePath("/administratif", "layout");
  return { status: "success", message: retired ? "Équipement retiré du suivi." : "Équipement remis en service." };
}
