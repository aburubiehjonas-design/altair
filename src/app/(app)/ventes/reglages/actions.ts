"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import {
  SalesSettingsError,
  archiveFamily,
  createSuggestedFamilies,
  deleteFamilyRule,
  deleteServicePeriod,
  saveFamily,
  saveServicePeriod,
  setFamilyRule,
} from "@/lib/services/finance/sales-settings";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

async function run(label: string, fn: () => Promise<string>): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath("/ventes/reglages");
    revalidatePath("/finance/resultat");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof SalesSettingsError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError) {
      return {
        status: "error",
        message:
          e.permission === "establishment"
            ? "Réservé aux membres sans restriction d'établissement (ou établissement hors de votre périmètre)."
            : e.message,
      };
    }
    console.error(`[ventes/reglages] ${label}`, e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

export async function saveFamilyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  const id = String(f.get("id") ?? "") || undefined;
  return run("famille", async () => {
    await saveFamily(s.ctx, { id, name: String(f.get("name") ?? "") });
    return id
      ? "Famille renommée."
      : "Famille ajoutée. Si vous l'aviez archivée, ses correspondances s'appliquent de nouveau.";
  });
}

export async function archiveFamilyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  return run("archivage", async () => {
    await archiveFamily(s.ctx, String(f.get("id") ?? ""));
    return "Famille archivée : ses correspondances ne s'appliquent plus.";
  });
}

export async function suggestedFamiliesAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("sales.import");
  return run(
    "familles proposées",
    async () =>
      `${pluriel(await createSuggestedFamilies(s.ctx), "famille créée")}. Aucune correspondance n'a été ajoutée.`,
  );
}

export async function setRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  const kind = String(f.get("kind") ?? "") === "product" ? "product" : "category";
  return run("correspondance", async () => {
    await setFamilyRule(s.ctx, {
      kind,
      label: String(f.get("label") ?? ""),
      familyId: String(f.get("familyId") ?? ""),
    });
    return "Correspondance enregistrée (appliquée aussi aux ventes passées).";
  });
}

export async function deleteRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  return run("suppression correspondance", async () => {
    await deleteFamilyRule(s.ctx, String(f.get("id") ?? ""));
    return "Correspondance supprimée.";
  });
}

export async function saveServiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  const id = String(f.get("id") ?? "") || undefined;
  return run("service", async () => {
    const autre =
      id &&
      (await changedByOther(
        s.ctx,
        {
          entityType: "sales_service_period",
          entityId: id,
          action: "sales.service_period.save",
          label: "ce service",
        },
        f,
      ));
    if (autre) throw new SalesSettingsError(autre);
    await saveServicePeriod(s.ctx, String(f.get("establishmentId") ?? ""), {
      id,
      name: String(f.get("name") ?? ""),
      start: String(f.get("start") ?? ""),
      end: String(f.get("end") ?? ""),
    });
    return id ? "Service modifié." : "Service ajouté.";
  });
}

export async function deleteServiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("sales.import");
  return run("suppression service", async () => {
    await deleteServicePeriod(s.ctx, String(f.get("establishmentId") ?? ""), String(f.get("id") ?? ""));
    return "Service supprimé.";
  });
}
