"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import {
  addLabDocuments,
  cancelLabVisit,
  checkLabFiles,
  recordLabVisit,
  removeLabDocument,
  activeLabContractId,
  saveLabContract,
  setLabResult,
  type LabDocKind,
} from "@/lib/services/haccp/lab-sampling";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { toHygieneError } from "../hygiene-errors";
import { hasPermission } from "@/lib/auth/permissions";
import { siPersonne } from "@/lib/notify/prevenu";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

const ecartDit = (told: boolean | undefined, chef: boolean) =>
  `Analyse non conforme : un écart est ouvert${told ? ", les responsables sont prévenus" : ""}.${siPersonne(told, chef)}`;

async function docsOf(f: FormData) {
  const files = f.getAll("doc").filter((x): x is File => x instanceof File && x.size > 0);
  return Promise.all(files.map(async (x) => ({ bytes: await octetsRecus(x), name: x.name })));
}

export async function saveLabContractAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      const id = str(f, "id");
      const autre = id
        ? await changedByOther(s.ctx, { entityType: "lab_contract", entityId: id, action: "lab_contract.update" }, f)
        : await changedByOther(
            s.ctx,
            {
              entityType: "lab_contract",
              entityId: await activeLabContractId(s.ctx, str(f, "establishmentId")),
              action: "lab_contract.create",
              label: "le contrat",
            },
            f,
          );
      if (autre) return { status: "error", message: autre };
      const docs = await docsOf(f);
      if (docs.length) checkLabFiles(docs);
      const c = await saveLabContract(s.ctx, str(f, "id") || null, {
        establishmentId: str(f, "establishmentId"),
        providerName: str(f, "providerName"),
        contactPhone: str(f, "contactPhone"),
        contactEmail: str(f, "contactEmail"),
        startsOn: str(f, "startsOn"),
        endsOn: str(f, "endsOn"),
        visitsPerYear: str(f, "visitsPerYear"),
        notes: str(f, "notes"),
      });
      if (docs.length) await addLabDocuments(s.ctx, "contrat", c.id, docs);
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp/laboratoire");
    return { status: "success", message: "Contrat enregistré." };
  });
}

export async function recordLabVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let told: boolean | undefined;
    try {
      const docs = await docsOf(f);
      if (docs.length) checkLabFiles(docs);
      const v = await recordLabVisit(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        visitOn: str(f, "visitOn"),
        technicianName: str(f, "technicianName"),
        samples: str(f, "samples"),
        result: str(f, "result") as "en_attente",
        resultNote: str(f, "resultNote"),
      });
      told = v.told;
      if (docs.length) await addLabDocuments(s.ctx, "rapport", v.id, docs);
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp/laboratoire");
    return {
      status: "success",
      message:
        str(f, "result") === "non_conforme"
          ? `Passage enregistré. ${ecartDit(told, hasPermission(s.ctx, "haccp.manage"))}`
          : "Passage enregistré.",
    };
  });
}

export async function setLabResultAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let r: Awaited<ReturnType<typeof setLabResult>>;
  try {
    const autre = await changedByOther(
      s.ctx,
      {
        entityType: "lab_visit",
        entityId: str(f, "id"),
        action: ["lab_visit.result", "lab_visit.result_correct"],
        label: "ce résultat",
      },
      f,
    );
    if (autre) return { status: "error", message: autre };
    r = await setLabResult(s.ctx, str(f, "id"), {
      result: str(f, "result"),
      resultNote: str(f, "resultNote"),
      correctionReason: str(f, "correctionReason"),
    });
  } catch (e) {
    return toHygieneError(e);
  }
  // C01-348 : la liste s'ouvre sur « En attente » ; « Résultat enregistré » faisait croire l'analyse rendue.
  if (r.suite === "inchange")
    return {
      status: "error",
      message:
        str(f, "result") === "en_attente"
          ? "Choisissez « Conforme » ou « Non conforme » : le résultat est encore en attente."
          : "Rien n'a changé : le résultat enregistré est déjà celui-ci.",
    };
  revalidatePath("/haccp/laboratoire");
  return {
    status: "success",
    message:
      r.suite === "en_attente"
        ? "Commentaire enregistré. Le résultat reste en attente : choisissez « Conforme » ou « Non conforme » dès que vous l'avez."
        : r.told === undefined
          ? "Résultat enregistré."
          : `Résultat enregistré. ${ecartDit(r.told, hasPermission(s.ctx, "haccp.manage"))}`,
  };
}

export async function cancelLabVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelLabVisit(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp/laboratoire");
  return { status: "success", message: "Passage annulé (conservé au registre avec le motif)." };
}

/** Un fichier par requête (limite d'envoi 5 Mo), envoyé par le client. */
export async function addLabDocAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const kind: LabDocKind = str(f, "kind") === "contrat" ? "contrat" : "rapport";
  const perm = kind === "contrat" ? "haccp.manage" : "haccp.record";
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      await addLabDocuments(s.ctx, kind, str(f, "targetId"), await docsOf(f));
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp/laboratoire");
    return { status: "success", message: "Document ajouté." };
  });
}

export async function removeLabDocAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  try {
    await removeLabDocument(s.ctx, str(f, "id"));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp/laboratoire");
  return { status: "success", message: "Document retiré (gardé dans l'historique)." };
}
