"use server";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { uploadMyFile, withdrawMyFile } from "@/lib/services/team/employee-fichiers";
import type { FormState } from "@/components/ui/action-form";
import { ZodError } from "zod";
import {
  PayrollDeductionError,
  cancelMyAdvance,
  fmtAmount,
  requestAdvance,
} from "@/lib/services/team/payroll-deductions";
import { monthLabel } from "@/lib/services/finance/period-guard";
import { PlanningSignatureError } from "@/lib/services/team/planning-signatures-commun";
import { saveMySignature, signMyPeriod } from "@/lib/services/team/planning-signatures-salarie";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { signWithMySignature } from "@/lib/services/team/signatures-signataire";
import { TransportError } from "@/lib/services/team/transport-commun";
import { declareNoPass, submitMyPass, withdrawMyPass } from "@/lib/services/team/transport-salarie";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { mergeReadPass, passKindLabel, readPassText } from "@/lib/team/transport";
import { asForm } from "@/lib/web/action-args";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

const frDate = (iso: string) => iso.split("-").reverse().join("/");

/** Le salarié dépose un document sur sa fiche (arrêt maladie, pièce d'identité…). */
export async function uploadMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size)
      return { status: "error", message: "Choisissez un fichier ou prenez une photo." };
    try {
      await uploadMyFile(s.ctx, {
        category: String(f.get("category") ?? ""),
        title: String(f.get("title") ?? ""),
        fileName: file.name,
        bytes: await octetsRecus(file),
        sickFrom: String(f.get("arretDu") ?? ""),
        sickTo: String(f.get("arretAu") ?? ""),
      });
    } catch (e) {
      if (e instanceof SpaceError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
      console.error("[mon planning, dépôt]", e);
      return {
        status: "error",
        message: "Erreur technique : le document n'a pas été envoyé. Réessayez dans un instant.",
      };
    }
    revalidatePath("/mon-planning/documents");
    revalidatePath("/mon-planning/absences");
    return { status: "success", message: "Document envoyé à votre responsable." };
  });
}

/** Le salarié retire un document envoyé par erreur, dans les 24 heures. */
export async function withdrawMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  try {
    await withdrawMyFile(s.ctx, String(f.get("id") ?? ""));
  } catch (e) {
    if (e instanceof SpaceError || e instanceof PermissionDeniedError) {
      revalidatePath("/mon-planning/documents");
      return { status: "error", message: e.message };
    }
    console.error("[mon planning, dépôt]", e);
    return { status: "error", message: "Erreur technique : le document n'a pas été retiré." };
  }
  revalidatePath("/mon-planning/documents");
  return { status: "success", message: "Document retiré." };
}

/** Demande d'acompte sur salaire (v0.268), envoyée à la direction de l'établissement. */
export async function requestAdvanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let sent: Awaited<ReturnType<typeof requestAdvance>>;
    try {
      sent = await requestAdvance(s.ctx, {
        month: String(f.get("month") ?? ""),
        amount: String(f.get("amount") ?? ""),
        note: String(f.get("note") ?? ""),
      });
    } catch (e) {
      if (e instanceof PayrollDeductionError || e instanceof PermissionDeniedError)
        return { status: "error", message: e.message };
      if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
      console.error("[mon planning, acompte]", e);
      return {
        status: "error",
        message: "Erreur technique : la demande n'a pas été envoyée. Réessayez dans un instant.",
      };
    }
    revalidatePath("/mon-planning/acompte");
    // Le montant relu : « 3000 » tapé pour « 300 » se voit tout de suite, la demande peut encore être retirée (tour 45).
    return {
      status: "success",
      message: `Demande envoyée à votre responsable. Vous demandez ${fmtAmount(sent.amount)} pour ${monthLabel(sent.monthFrom).toLowerCase()}.`,
    };
  });
}

/** Le salarié retire sa demande d'acompte encore en attente. */
export async function cancelMyAdvanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  try {
    await cancelMyAdvance(s.ctx, String(f.get("id") ?? ""));
  } catch (e) {
    if (e instanceof PayrollDeductionError || e instanceof PermissionDeniedError) {
      revalidatePath("/mon-planning/acompte");
      return { status: "error", message: e.message };
    }
    console.error("[mon planning, acompte]", e);
    return { status: "error", message: "Erreur technique : la demande n'a pas été retirée." };
  }
  revalidatePath("/mon-planning/acompte");
  return { status: "success", message: "Demande retirée." };
}

/**
 * Le salarié signe une période envoyée par son responsable (v0.272) : la première fois avec sa signature tracée,
 * ensuite d'un clic (signature gardée). Adresse IP et appareil sont gardés au journal de preuve.
 */
export async function signMyPeriodAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  try {
    await signMyPeriod(
      s.ctx,
      String(f.get("periode") ?? ""),
      String(f.get("debut") ?? ""),
      f.get("drawing") ? String(f.get("drawing")) : null,
      await requestMeta(),
      undefined,
      String(f.get("empreinte") ?? ""),
    );
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError) {
      // Horaires changés depuis l'ouverture de la page : elle se met à jour avec ceux à relire.
      revalidatePath("/mon-planning/signer");
      return { status: "error", message: e.message };
    }
    console.error("[mon planning, signature]", e);
    return {
      status: "error",
      message: "Erreur technique : la signature n'a pas été enregistrée. Réessayez dans un instant.",
    };
  }
  revalidatePath("/mon-planning");
  revalidatePath("/mon-planning/signer");
  return { status: "success", message: "Horaires signés. Merci !" };
}

/** Mon planning › Ma signature (v0.286) : tracer ou refaire sa signature, régler son paraphe. */
export async function saveMySignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const drawing = f.get("drawing") ? String(f.get("drawing")) : null;
  // « Refaire ma signature » ouvert mais cadre vide : ne pas annoncer une signature enregistrée.
  if (f.has("drawing") && !drawing) return { status: "error", message: "Tracez votre signature dans le cadre." };
  try {
    await saveMySignature(s.ctx, { drawing, initials: String(f.get("initials") ?? "") }, await requestMeta());
  } catch (e) {
    if (e instanceof PlanningSignatureError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[mon planning, ma signature]", e);
    return {
      status: "error",
      message: "Erreur technique : la signature n'a pas été enregistrée. Réessayez dans un instant.",
    };
  }
  revalidatePath("/mon-planning", "layout");
  return { status: "success", message: drawing ? "Signature et paraphe enregistrés." : "Paraphe enregistré." };
}

/** Signer un document de l'employeur avec sa signature enregistrée, depuis son compte (v0.286). */
export async function signWithMySignatureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  let emailed = false;
  try {
    const r = await signWithMySignature(s.ctx, String(f.get("id") ?? ""), await requestMeta());
    deliverAfterResponse(r.organizationId);
    emailed = r.emailed;
  } catch (e) {
    if (e instanceof SignatureError || e instanceof PermissionDeniedError) {
      // Annulé par le responsable, ou déjà signé sur un autre téléphone : le document ne reste pas « à signer ».
      revalidatePath("/mon-planning", "layout");
      return { status: "error", message: e.message };
    }
    console.error("[mon planning, signer un document]", e);
    return { status: "error", message: "Erreur technique : le document n'a pas été signé. Réessayez dans un instant." };
  }
  revalidatePath("/mon-planning", "layout");
  return {
    status: "success",
    message: `Document signé. L'exemplaire signé est dans vos documents${emailed ? " et vous est envoyé par e-mail" : ""}.`,
  };
}

/**
 * Navigo et transports (audit RH 20/12) : le salarié dépose son justificatif. Un PDF texte (attestation Île-de-France
 * Mobilités, facture) pré-remplit le type, le prix et les dates laissés vides ; rien n'est validé sans la direction.
 */
export async function submitMyPassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size)
      return { status: "error", message: "Prenez une photo ou choisissez le PDF." };
    const bytes = await octetsRecus(file);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    let read: ReturnType<typeof readPassText> = {};
    if (bytes[0] === 0x25 && bytes[1] === 0x50) {
      try {
        // PDF lu dans un processus borné (audit cyber CX-08) : une « bombe » PDF ne peut plus arrêter le serveur.
        const { readPdfSandboxed } = await import("@/lib/files/pdf-sandbox");
        read = readPassText((await readPdfSandboxed(bytes, { merged: true })).merged ?? "");
      } catch {
        read = {};
      }
    }
    const { kind, amount, coverStart, coverEnd } = mergeReadPass(
      { kind: v("kind"), amount: v("amount"), coverStart: v("coverStart"), coverEnd: v("coverEnd") },
      read,
      v("defaultMonth"),
    );
    // Lu sur le PDF et différent du formulaire : on le dit, pour que le salarié puisse signaler une erreur.
    const corrected =
      kind !== v("kind") || amount !== v("amount") || coverStart !== v("coverStart") || coverEnd !== v("coverEnd");
    if (!amount || !coverStart || !coverEnd)
      return { status: "error", message: "Indiquez le prix et les dates de validité écrits sur le justificatif." };
    try {
      const r = await submitMyPass(
        s.ctx,
        { kind: kind as never, amount, coverStart, coverEnd, employerRatePct: "50" },
        { fileName: file.name, bytes },
        read.holder ?? null,
      );
      revalidatePath("/mon-planning/transport");
      revalidatePath("/mon-planning/documents");
      // Le prix et les dates relus, comme pour un acompte : « 908 » tapé pour « 90,80 » se voit et se retire aussitôt (tour 78).
      const sent = `${passKindLabel(kind)}, ${fmtAmount(r.amount)}, du ${frDate(coverStart)} au ${frDate(coverEnd)}`;
      if (r.holderOk === false)
        return {
          status: "success",
          message: `Envoyé. Le nom lu sur le document ne semble pas être le vôtre : votre responsable vérifiera. ${sent}.`,
        };
      return {
        status: "success",
        message: `Envoyé à votre responsable. ${corrected ? "Lu sur le PDF : " : ""}${sent}.`,
      };
    } catch (e) {
      if (e instanceof TransportError || e instanceof PermissionDeniedError)
        return { status: "error", message: e.message };
      console.error("[mon planning, transport]", e);
      return {
        status: "error",
        message: "Erreur technique : le justificatif n'a pas été envoyé. Réessayez dans un instant.",
      };
    }
  });
}

/** Le salarié retire un justificatif envoyé par erreur, tant qu'il n'est pas vérifié. */
export async function withdrawMyPassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  try {
    await withdrawMyPass(s.ctx, String(f.get("id") ?? ""));
  } catch (e) {
    if (e instanceof TransportError || e instanceof PermissionDeniedError) {
      revalidatePath("/mon-planning/transport");
      return { status: "error", message: e.message };
    }
    console.error("[mon planning, transport]", e);
    return { status: "error", message: "Erreur technique : le justificatif n'a pas été retiré." };
  }
  revalidatePath("/mon-planning/transport");
  revalidatePath("/mon-planning/documents");
  return { status: "success", message: "Justificatif retiré." };
}

/** « Je n'ai plus d'abonnement » : plus aucune demande jusqu'au prochain dépôt. */
export async function declareNoPassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  try {
    await declareNoPass(s.ctx, String(f.get("month") ?? ""));
  } catch (e) {
    if (e instanceof TransportError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[mon planning, transport]", e);
    return {
      status: "error",
      message: "Erreur technique : votre réponse n'a pas été enregistrée. Réessayez dans un instant.",
    };
  }
  revalidatePath("/mon-planning/transport");
  return { status: "success", message: "C'est noté : plus de demande de justificatif." };
}
