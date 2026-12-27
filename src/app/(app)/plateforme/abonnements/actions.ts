"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError, isPlatformAdmin } from "@/lib/services/platform/platform";
import {
  cancelInvoice,
  confirmBatch,
  createBatch,
  dropBatch,
  markAllTransfers,
  markTransfer,
  reportRefusal,
  undoTransfer,
} from "@/lib/services/billing/collections";
import { stopNow } from "@/lib/services/billing/billing-admin";
import { saveSettings } from "@/lib/services/billing/settings";
import { DomainError } from "@/lib/errors";
import { centsLabel } from "@/lib/billing/pricing";
import { pluriel } from "@/lib/format/pluriel";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { adminCodeError } from "../admin-code";

type Admin = { userId: string; meta: { ip: string | null } };
const text = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

/** Un geste du fondateur : droit relu en base, code à 6 chiffres si le geste est grave, puis pages remises à jour. */
async function gesture(
  f: FormData,
  run: (a: Admin) => Promise<string>,
  opts: { code?: boolean } = {},
): Promise<FormState> {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const a = { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
  if (opts.code) {
    const refused = await adminCodeError(a.userId, f, a.meta);
    if (refused) return refused;
  }
  let message: string;
  try {
    message = await run(a);
  } catch (e) {
    if (e instanceof PlatformAccessError) notFound();
    if (e instanceof DomainError) return { status: "error", message: e.message };
    console.error("[plateforme abonnements]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié." };
  }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message };
}

export async function saveSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) => {
      const r = await saveSettings(
        a.userId,
        {
          creditorId: text(f, "creditorId"),
          iban: text(f, "iban"),
          fileVersion: text(f, "fileVersion"),
          pennylaneToken: text(f, "pennylaneToken"),
          removePennylane: text(f, "removePennylane") === "1",
        },
        a.meta,
      );
      return [
        r.opened ? "Enregistré : les abonnements sont ouverts." : "Réglages enregistrés.",
        ...(r.pennylane ? [`Pennylane est relié à « ${r.pennylane} ».`] : []),
      ].join(" ");
    },
    { code: true },
  );
}

export async function createBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  let id = "";
  const r = await gesture(f, async (a) => {
    id = (await createBatch(a.userId, a.meta)).id;
    return "Fichier créé.";
  });
  if (r.status !== "success") return r;
  redirect(`/plateforme/abonnements/prelevements/${id}`);
}

export async function confirmBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) => `${pluriel(await confirmBatch(a.userId, text(f, "id"), a.meta), "facture payée", "factures payées")}.`,
  );
}

export async function dropBatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) =>
      `Fichier abandonné : ${pluriel(await dropBatch(a.userId, text(f, "id"), a.meta), "facture attend", "factures attendent")} un nouveau fichier.`,
    { code: true },
  );
}

export async function reportRefusalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(f, async (a) => {
    const i = await reportRefusal(a.userId, text(f, "id"), text(f, "reason"), a.meta);
    return `Refus noté pour ${i.number} : le membre reçoit un e-mail avec les coordonnées du virement.`;
  });
}

export async function markTransferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(f, async (a) => `${(await markTransfer(a.userId, text(f, "id"), a.meta)).number} est payée.`);
}

export async function markAllTransfersAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(f, async (a) => {
    const r = await markAllTransfers(a.userId, text(f, "id"), Number(text(f, "total")), a.meta);
    return `${pluriel(r.count, "facture payée", "factures payées")} : ${centsLabel(r.ttcCents)}.`;
  });
}

export async function undoTransferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) => `${(await undoTransfer(a.userId, text(f, "id"), a.meta)).number} est de nouveau à régler.`,
  );
}

export async function cancelInvoiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) => {
      const i = await cancelInvoice(a.userId, text(f, "id"), a.meta);
      return i.status === "payee"
        ? `${i.number} est annulée par un avoir. Elle était payée : remboursez le membre depuis votre banque.`
        : `${i.number} est annulée par un avoir.`;
    },
    { code: true },
  );
}

export async function stopNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return gesture(
    f,
    async (a) => {
      await stopNow(a.userId, text(f, "organizationId"), text(f, "id"), a.meta);
      return "Abonnement arrêté. Les factures déjà émises restent dues.";
    },
    { code: true },
  );
}
