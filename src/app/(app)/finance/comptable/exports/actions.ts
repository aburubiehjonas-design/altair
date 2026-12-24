"use server";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PennylaneError } from "@/lib/pennylane/client";
import { EXPORT_PERMISSION, requestExport, type ExportKind } from "@/lib/services/finance/accounting-ledger";
import { asForm } from "@/lib/web/action-args";

/** Demander un FEC ou un grand livre à Pennylane : un clic, puis retour sur la page qui suit sa préparation. */
export async function exportAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage(EXPORT_PERMISSION);
  const est = String(f.get("e") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(est)) redirect("/finance/comptable/exports");
  const kind: ExportKind = f.get("kind") === "gl" ? "gl" : "fec";
  const from = String(f.get("du") ?? ""),
    to = String(f.get("au") ?? "");
  let q: string;
  try {
    const id = await requestExport(s.ctx, est, kind, from, to);
    q = `k=${kind}&id=${id}`;
  } catch (e) {
    if (!(e instanceof PennylaneError)) throw e;
    q = `pl=${e.code === "introuvable" ? "relier" : e.status === 403 ? "droit" : e.status === 422 ? "periode" : "erreur"}`;
  }
  redirect(`/finance/comptable/exports?${new URLSearchParams({ e: est, du: from, au: to })}&${q}`);
}
