"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { BankError } from "@/lib/services/finance/bank-commun";
import { addRule, createDefaultRules, removeRule, saveAccount, setAccountArchived } from "@/lib/services/finance/bank";
import { deleteAccount, deleteImport, importStatement } from "@/lib/services/finance/bank-releves";
import { archivePlanItem, savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { matchInvoice, setCategory, setInvoicePaid, unmatchInvoice } from "@/lib/services/finance/bank-mouvements";
import { MAX_STATEMENT_BYTES } from "@/lib/bank/statement";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { CashError, saveCashSettings } from "@/lib/services/finance/cash-position";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { Money, formatEUR } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { asForm, asText } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof BankError || e instanceof CashError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[banque]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const refresh = () => {
  revalidatePath("/banque", "layout");
  revalidatePath("/achats", "layout");
};
const done = (message: string): FormState => {
  refresh();
  return { status: "success", message };
};

export async function saveAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  const id = str(f, "id") || null;
  try {
    const other =
      id &&
      (await changedByOther(
        s.ctx,
        { entityType: "bank_account", entityId: id, action: "bank_account.update", label: "ce compte" },
        f,
      ));
    if (other) return { status: "error", message: other };
    await saveAccount(s.ctx, id, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      bankName: str(f, "bankName"),
      ibanLast4: str(f, "ibanLast4"),
      openingBalance: str(f, "openingBalance"),
      openingDate: str(f, "openingDate"),
      alertThreshold: str(f, "alertThreshold") || "0",
    });
  } catch (e) {
    return fail(e);
  }
  return done(id ? "Compte enregistré." : "Compte ajouté : importez maintenant un relevé.");
}

export async function archiveAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await setAccountArchived(s.ctx, str(f, "id"), str(f, "archived") === "1");
  } catch (e) {
    return fail(e);
  }
  return done(str(f, "archived") === "1" ? "Compte archivé." : "Compte réactivé.");
}

export type ImportResult = FormState & {
  detail?: {
    rows: number;
    inserted: number;
    duplicates: number;
    maybeTwice?: number;
    /** Solde écrit par la banque différent du solde calculé : la phrase à montrer. */
    bankGap?: string | null;
    categorized: number;
    matched: number;
    errors: { line: number; message: string }[];
  };
};
export async function importAction(_p: ImportResult, f: FormData): Promise<ImportResult> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Choisissez le fichier du relevé (CSV ou OFX)." };
  if (file.size > MAX_STATEMENT_BYTES) return { status: "error", message: "Fichier trop volumineux (5 Mo au plus)." };
  if (!/\.(csv|txt|ofx|qfx)$/i.test(file.name))
    return { status: "error", message: "Format attendu : CSV ou OFX (téléchargé depuis votre banque en ligne)." };
  const bytes = Buffer.from(await octetsRecus(file));
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    content = new TextDecoder("windows-1252").decode(bytes);
  }
  try {
    const r = await importStatement(s.ctx, { accountId: str(f, "accountId"), fileName: file.name, content });
    if (!r.ok)
      return {
        status: "error",
        message: `Relevé refusé : ${pluriel(r.errors.length, "ligne illisible")}. Rien n'a été enregistré.`,
        detail: { rows: 0, inserted: 0, duplicates: 0, categorized: 0, matched: 0, errors: r.errors.slice(0, 20) },
      };
    revalidatePath("/banque", "layout");
    revalidatePath("/achats", "layout");
    return {
      status: "success",
      message: `${pluriel(r.inserted, "opération ajoutée")}${r.duplicates ? `, ${pluriel(r.duplicates, "déjà présente ignorée", "déjà présentes ignorées")}` : ""}.`,
      detail: {
        ...r,
        bankGap:
          r.bankGap &&
          `Au ${r.bankGap.date.split("-").reverse().join("/")}, votre banque écrit ${formatEUR(Money.of(r.bankGap.bank))} et ALTAIR calcule ${formatEUR(Money.of(r.bankGap.computed))}.`,
        errors: r.errors.slice(0, 20),
      },
    };
  } catch (e) {
    return fail(e);
  }
}

export async function categoryAction(id: string, category: string | null) {
  id = asText(id);
  const s = await requirePage("bank.manage");
  try {
    await setCategory(s.ctx, id, category);
  } catch (e) {
    return fail(e);
  }
  return done("Classée.");
}

export async function noteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await setCategory(s.ctx, str(f, "id"), str(f, "category") || null, str(f, "note"));
  } catch (e) {
    return fail(e);
  }
  return done("Opération enregistrée.");
}

export async function ruleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  let r;
  try {
    r = await addRule(
      s.ctx,
      { keyword: str(f, "keyword"), direction: str(f, "direction") as "in", category: str(f, "category") },
      { applyToExisting: str(f, "apply") === "1" },
    );
  } catch (e) {
    return fail(e);
  }
  return done(`Règle enregistrée${r.applied ? ` · ${pluriel(r.applied, "opération classée")}` : ""}.`);
}

export async function removeRuleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await removeRule(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Règle retirée.");
}

export async function defaultRulesAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("bank.manage");
  let n;
  try {
    n = await createDefaultRules(s.ctx);
  } catch (e) {
    return fail(e);
  }
  return done(`${pluriel(n, "règle ajoutée")}.`);
}

export async function matchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  let inv;
  try {
    inv = await matchInvoice(s.ctx, str(f, "id"), str(f, "invoiceId"));
  } catch (e) {
    return fail(e);
  }
  return done(`Rapprochée : ${inv.supplier}, facture ${inv.invoiceNumber} (marquée payée).`);
}

export async function unmatchAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await unmatchInvoice(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Rapprochement retiré : la facture est de nouveau à payer.");
}

export async function paidAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await setInvoicePaid(s.ctx, str(f, "invoiceId"), str(f, "paidAt") || null);
  } catch (e) {
    return fail(e);
  }
  if (str(f, "kind") === "avoir") return done("Avoir marqué utilisé : il n'est plus déduit des factures à payer.");
  return done(str(f, "paidAt") ? "Facture marquée payée." : "Facture remise à payer.");
}

export async function planAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  const id = str(f, "id") || null;
  try {
    await savePlanItem(s.ctx, id, {
      establishmentId: str(f, "establishmentId"),
      label: str(f, "label"),
      category: str(f, "category"),
      direction: str(f, "direction") as "out",
      amount: str(f, "amount"),
      startDate: str(f, "startDate"),
      recurrence: str(f, "recurrence") as "once",
      endDate: str(f, "endDate"),
    });
  } catch (e) {
    return fail(e);
  }
  return done(id ? "Flux enregistré." : "Flux ajouté à la prévision.");
}

export async function archivePlanAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    await archivePlanItem(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  return done("Flux retiré de la prévision.");
}

export async function deleteImportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  let r: Awaited<ReturnType<typeof deleteImport>>;
  try {
    r = await deleteImport(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  // La ligne du relevé disparaît avec son formulaire : le résultat est affiché par la page.
  redirect(
    `/banque/import?e=${encodeURIComponent(str(f, "establishmentId"))}&supprime=${r.removed}&factures=${r.invoicesReopened}`,
  );
}

export async function deleteAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  let r: Awaited<ReturnType<typeof deleteAccount>>;
  try {
    r = await deleteAccount(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect(
    `/banque/comptes?e=${encodeURIComponent(str(f, "establishmentId"))}&supprime=${r.removed}&factures=${r.invoicesReopened}`,
  );
}

export async function cashSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    const input = {
      vatRegime: str(f, "vatRegime") as "monthly" | "quarterly" | "",
      vatDueDay: str(f, "vatDueDay"),
      alertThreshold: str(f, "alertThreshold"),
    };
    await saveCashSettings(s.ctx, str(f, "establishmentId"), input, undefined, champsInchanges(f));
  } catch (e) {
    return fail(e);
  }
  return done("Réglages de trésorerie enregistrés.");
}
