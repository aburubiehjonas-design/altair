"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  archiveContact,
  findCompanies,
  restoreContact,
  saveContact,
  type ContactInput,
} from "@/lib/services/administratif/administratif-annuaire";
import { DirectoryError } from "@/lib/structure/company-directory";
import { DomainError } from "@/lib/errors";
import { pluriel } from "@/lib/format/pluriel";
import type { FormState } from "@/components/ui/action-form";
import { asForm, asText } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administratif annuaire]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function saveContactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = str(f, "id") || null;
    try {
      const other = await changedByOther(
        s.ctx,
        { entityType: "directory_contact", entityId: id ?? "", action: "directory_contact.update" },
        f,
      );
      if (other) return { status: "error", message: other };
      await saveContact(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          name: str(f, "name"),
          trade: str(f, "trade") as ContactInput["trade"],
          contactName: str(f, "contactName"),
          phone: str(f, "phone"),
          email: str(f, "email"),
          siret: str(f, "siret"),
          addressLine: str(f, "addressLine"),
          postalCode: str(f, "postalCode"),
          city: str(f, "city"),
          note: str(f, "note"),
          urgent: f.get("urgent") === "on",
        },
        id,
      );
    } catch (e) {
      return fail(e);
    }
    revalidatePath("/administratif", "layout");
    return { status: "success", message: id ? "Contact modifié." : "Contact ajouté." };
  });
}

export async function archiveContactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  let served: string[];
  try {
    served = (await archiveContact(s.ctx, str(f, "id"))).equipment;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administratif", "layout");
  const more = served.length - 3;
  return {
    status: "success",
    message: `Contact retiré de l'annuaire.${
      served.length
        ? ` Il reste le dépanneur de ${served.slice(0, 3).join(", ")}${more > 0 ? ` et de ${pluriel(more, "autre équipement", "autres équipements")}` : ""} : changez-le dans Pannes et entretien.`
        : ""
    }`,
  };
}

export async function restoreContactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const { name } = await restoreContact(s.ctx, str(f, "id"));
    revalidatePath("/administratif", "layout");
    return { status: "success", message: `${name} est de retour dans l'annuaire.` };
  } catch (e) {
    return fail(e);
  }
}

/** Recherche dans l'annuaire public des entreprises (nom ou SIRET) : seul le texte tapé est envoyé. */
export async function findCompaniesAction(q: string) {
  q = asText(q);
  const s = await requirePage("compliance.manage");
  try {
    return { rows: await findCompanies(s.ctx, String(q).slice(0, 80)), error: null };
  } catch (e) {
    if (e instanceof DirectoryError) return { rows: [], error: e.message };
    console.error("[administratif annuaire]", e);
    return { rows: [], error: "Recherche indisponible : remplissez la fiche à la main." };
  }
}
