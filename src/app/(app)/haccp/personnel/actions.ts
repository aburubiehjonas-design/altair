"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { requestMeta, refusPrenom, requirePage } from "@/lib/auth/session";
import { addHygieneProof, setHygieneRenewal, signHygieneRules } from "@/lib/services/haccp/haccp-personnel";
import type { FormState } from "@/components/ui/action-form";
import { toHygieneError } from "../hygiene-errors";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function addHygieneProofAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let withFile = false;
    try {
      const photo = f.get("photo");
      const file =
        photo instanceof File && photo.size > 0
          ? { fileName: photo.name || "attestation.jpg", bytes: new Uint8Array(await photo.arrayBuffer()) }
          : null;
      withFile = file !== null;
      await addHygieneProof(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          employeeId: str(f, "employeeId"),
          proof: str(f, "proof") || undefined,
          provider: str(f, "provider"),
          doneOn: str(f, "doneOn"),
          renewYears: str(f, "renewYears") || "0",
          renewOn: str(f, "renewOn"),
        },
        file,
      );
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp", "layout");
    return {
      status: "success",
      message: withFile
        ? "Attestation enregistrée. Elle est aussi rangée dans les documents du salarié."
        : "Attestation enregistrée, sans document joint.",
    };
  });
}

export async function setHygieneRenewalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await setHygieneRenewal(s.ctx, str(f, "establishmentId"), str(f, "trainingId"), str(f, "validUntil") || null);
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: str(f, "validUntil") ? "Rappel enregistré." : "Rappel retiré." };
}

export async function signHygieneRulesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let name = "";
  try {
    ({ name } = await signHygieneRules(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        employeeId: str(f, "employeeId"),
        drawing: str(f, "drawing"),
        agreed: f.get("agreed") === "1",
      },
      await requestMeta(),
    ));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp", "layout");
  // Retour direct à la liste : la personne suivante touche son nom (aucune étape de plus).
  redirect(
    `/haccp/personnel?e=${encodeURIComponent(str(f, "establishmentId"))}&signe=${encodeURIComponent(name)}`,
    RedirectType.replace,
  );
}
