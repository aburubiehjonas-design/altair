"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { closedVisitNote } from "@/lib/services/administratif/administratif-fermetures";
import { deNom } from "@/lib/format/lieu";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { cancelIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { correctIssue, reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { setIssueStatus } from "@/lib/services/compliance/maintenance-etat";
import { addQuote, decideQuote, releaseQuote, withdrawQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice, detachInvoice, invoiceElsewhere } from "@/lib/services/compliance/maintenance-factures";
import { db } from "@/lib/db/pool";
import { dayWords } from "@/lib/maintenance/passage";
import { oldInvoice, visitMessage } from "@/lib/maintenance/visit";
import { addIssueNote, addPrecision } from "@/lib/services/compliance/maintenance-suivi";
import { recordVisit } from "@/lib/services/compliance/maintenance-visite";
import { siPersonne } from "@/lib/notify/prevenu";
import { Money, formatEUR } from "@/lib/finance";
import type { FormState } from "@/components/ui/action-form";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DomainError || e instanceof MaintenanceError) return { status: "error", message: e.message };
  console.error("[maintenance]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
async function run(
  perm: "maintenance.report" | "maintenance.manage" | "maintenance.approve",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/maintenance", "layout");
  revalidatePath("/administratif", "layout");
  return { status: "success", message };
}

export async function reportIssueAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("maintenance.report");
  const file = f.get("photo");
  let r: Awaited<ReturnType<typeof reportIssue>>;
  try {
    const photo = file instanceof File && file.size > 0 ? await octetsRecus(file) : null;
    r = await reportIssue(
      s.ctx,
      {
        equipmentId: str(f, "equipmentId"),
        establishmentId: str(f, "establishmentId") || undefined,
        title: str(f, "title"),
        description: str(f, "description"),
        severity: str(f, "severity") as "mineur",
      },
      photo,
    );
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/maintenance", "layout");
  revalidatePath("/administratif", "layout");
  redirect(`/maintenance/pannes/${r.id}?ok=${r.told ? "1" : r.told === false ? "personne" : "deja"}`);
}
export async function correctIssueAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.report", async (ctx) => {
    const id = str(f, "id");
    const other = await changedByOther(
      ctx,
      { entityType: "maintenance_issue", entityId: id, action: "maintenance_issue.correct" },
      f,
    );
    if (other) throw new MaintenanceError(other);
    const file = f.get("photo");
    const photo =
      file instanceof File && file.size > 0
        ? await octetsRecus(file)
        : str(f, "removePhoto") === "oui"
          ? null
          : undefined;
    await correctIssue(
      ctx,
      id,
      {
        equipmentId: str(f, "equipmentId"),
        title: str(f, "title"),
        description: str(f, "description"),
        severity: str(f, "severity") as "mineur",
      },
      undefined,
      photo,
    );
    return "Signalement corrigé.";
  });
}
/** « Réparateur attendu jeudi » : lu par toute l'équipe sur la panne et dans la liste (C06-198). */
export async function addIssueNoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    const off = f.get("visitOff") === "on",
      visitOn = str(f, "visitOn");
    await addIssueNote(ctx, str(f, "id"), str(f, "note"), db, off ? null : visitOn);
    return off
      ? "Passage annulé, toute l'équipe le voit."
      : visitOn
        ? `Passage noté pour le ${dayWords(visitOn)}, toute l'équipe le voit.${await closedVisitNote(ctx, "maintenance_issue", str(f, "id"), visitOn)}`
        : "Nouvelle notée, toute l'équipe la voit.";
  });
}
/** « Toujours en panne », ou une précision : pour qui signale sans gérer (C06-270). */
export async function addPrecisionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.report", async (ctx) => {
    const r = await addPrecision(ctx, str(f, "id"), str(f, "note"));
    return `${r.reopened ? "Panne rouverte." : "Précision ajoutée."}${siPersonne(r.told, false) || (r.told ? " Les responsables sont prévenus." : "")}`;
  });
}
export async function setIssueStatusAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    const r = await setIssueStatus(ctx, {
      id: str(f, "id"),
      status: str(f, "status"),
      resolution: str(f, "resolution"),
    });
    if ("kept" in r && r.kept)
      return `Cette panne était déjà marquée réparée. Le premier texte est gardé : ${r.kept.slice(0, 200)}`;
    return r.status === "resolu"
      ? "Panne marquée réparée."
      : r.status === "en_cours"
        ? "Panne prise en charge."
        : "Panne rouverte.";
  });
}
export async function recordInterventionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("maintenance.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run("maintenance.manage", async (ctx) => {
      const rows = await recordVisit(
        ctx,
        {
          equipmentId: str(f, "equipmentId"),
          issueId: str(f, "issueId"),
          performedOn: str(f, "performedOn"),
          kind: str(f, "kind") as "preventive",
          provider: str(f, "provider"),
          description: str(f, "description"),
          costHt: str(f, "costHt"),
          invoiceRef: str(f, "invoiceRef"),
          nextDueOn: str(f, "nextDueOn"),
          resolveIssue: f.get("resolveIssue") === "on",
          registerTopic: str(f, "registerTopic"),
        },
        f.getAll("alsoEquipment").map(String),
        new Date(),
        db,
        str(f, "everyMonths"),
      );
      return visitMessage(rows);
    }),
  );
}

export async function cancelInterventionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    const { reopened } = await cancelIntervention(ctx, str(f, "id"), str(f, "reason"));
    return `Intervention annulée. Elle reste visible avec le motif.${reopened ? " La panne qu'elle réparait est rouverte." : ""}`;
  });
}

async function fileOf(f: FormData, key: string) {
  const v = f.get(key);
  return v instanceof File && v.size > 0 ? { bytes: await octetsRecus(v), name: v.name || null } : null;
}
const euros = (v: string | null) => (v ? formatEUR(Money.of(v)) : null);

export async function addQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    const r = await addQuote(
      ctx,
      {
        issueId: str(f, "issueId"),
        repairer: str(f, "repairer"),
        quoteRef: str(f, "quoteRef"),
        receivedOn: str(f, "receivedOn"),
        amountHt: str(f, "amountHt"),
        amountTtc: str(f, "amountTtc"),
        note: str(f, "note"),
      },
      await fileOf(f, "document"),
    );
    const read = r.read
      ? ` Lu dans le PDF${r.read.method === "facturx" ? " (facture électronique)" : ""} : ${[r.read.totalHt && `${euros(r.read.totalHt)} HT`, r.read.totalTtc && `${euros(r.read.totalTtc)} TTC`].filter(Boolean).join(", ") || "aucun montant, ceux que vous avez saisis sont gardés"}.`
      : "";
    return `Devis ${deNom(r.repairer)} ajouté${r.told ? " : la direction est prévenue pour le valider." : `, à valider.${siPersonne(r.told, hasPermission(ctx, "maintenance.approve"))}`}${read}`;
  });
}
export async function decideQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.approve", async (ctx) => {
    const decision = str(f, "decision");
    const { invoiceArrives } = await decideQuote(ctx, { id: str(f, "id"), decision, note: str(f, "note") });
    if (decision !== "valide") return "Devis refusé.";
    return invoiceArrives
      ? "Devis validé. Sa facture sera rattachée automatiquement dès qu'elle arrive dans Pennylane."
      : "Devis validé. Déposez la facture sur cette page quand vous la recevez.";
  });
}
export async function releaseQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.approve", async (ctx) => {
    const { reopened } = await releaseQuote(ctx, { id: str(f, "id"), reason: str(f, "reason") });
    return reopened
      ? `Devis abandonné. ${reopened > 1 ? `Les ${reopened} autres devis sont` : "L'autre devis est"} de nouveau à valider.`
      : "Devis abandonné.";
  });
}
export async function withdrawQuoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    await withdrawQuote(ctx, { id: str(f, "id"), reason: str(f, "reason") });
    return "Devis retiré. Vous pouvez en ajouter un autre.";
  });
}
export async function attachInvoiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    const r = await attachInvoice(
      ctx,
      {
        issueId: str(f, "issueId"),
        equipmentId: str(f, "equipmentId"),
        kind: (str(f, "kind") || null) as "entretien" | null,
        pennylaneRecordId: str(f, "pennylaneRecordId"),
        repairer: str(f, "repairer"),
        invoiceNumber: str(f, "invoiceNumber"),
        invoiceDate: str(f, "invoiceDate"),
        amountHt: str(f, "amountHt"),
        amountTtc: str(f, "amountTtc"),
      },
      await fileOf(f, "document"),
    );
    const twin = await invoiceElsewhere(ctx, r.id);
    return `Facture rattachée (${[r.amountHt && `${euros(r.amountHt)} HT`, r.amountTtc && `${euros(r.amountTtc)} TTC`].filter(Boolean).join(", ")}).${r.dateMissing ? " Date de la facture introuvable : celle d'aujourd'hui est notée. Si elle est fausse, détachez la facture et indiquez sa date." : oldInvoice(r.invoiceDate)}${twin ? ` Attention, la facture n° ${twin.number} est déjà comptée pour « ${twin.equipmentName} »${twin.issueTitle ? ` (${twin.issueTitle})` : ""}. Si c'est la même, détachez l'une des deux.` : ""}`;
  });
}
export async function detachInvoiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("maintenance.manage", async (ctx) => {
    await detachInvoice(ctx, str(f, "id"), str(f, "reason"));
    return "Facture détachée (reste visible avec le motif).";
  });
}
