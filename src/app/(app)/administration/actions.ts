"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { createCompany, createEstablishment, createHolding } from "@/lib/services/structure";

export type AdminState = { status: "idle" | "success" | "error"; message: string | null };

async function run(fn: () => Promise<unknown>, ok: string): Promise<AdminState> {
  try {
    await fn();
    revalidatePath("/", "layout");
    return { status: "success", message: ok };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    if (e instanceof Error && /duplicate key|holdings_pair_uq/.test(e.message + String((e as { cause?: unknown }).cause))) return { status: "error", message: "Cette participation existe déjà." };
    if (e instanceof Error && !/^Failed query/.test(e.message)) return { status: "error", message: e.message };
    console.error("[administration]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
}

export async function createCompanyAction(_p: AdminState, f: FormData): Promise<AdminState> {
  const s = await requirePage("structure.manage");
  return run(() => createCompany(s.ctx, { legalName: String(f.get("legalName") ?? ""), legalForm: String(f.get("legalForm") ?? ""), siren: String(f.get("siren") ?? ""), isHolding: f.get("isHolding") === "on" }), "Société créée.");
}
export async function createEstablishmentAction(_p: AdminState, f: FormData): Promise<AdminState> {
  const s = await requirePage("structure.manage");
  return run(() => createEstablishment(s.ctx, {
    companyId: String(f.get("companyId") ?? ""), name: String(f.get("name") ?? ""), kind: String(f.get("kind") ?? "restaurant") as "restaurant",
    addressLine: String(f.get("addressLine") ?? ""), postalCode: String(f.get("postalCode") ?? ""), city: String(f.get("city") ?? ""),
  }), "Établissement créé.");
}
export async function createHoldingAction(_p: AdminState, f: FormData): Promise<AdminState> {
  const s = await requirePage("structure.manage");
  return run(() => createHolding(s.ctx, { parentCompanyId: String(f.get("parentCompanyId") ?? ""), childCompanyId: String(f.get("childCompanyId") ?? ""), ownershipPct: String(f.get("ownershipPct") ?? "") }), "Participation enregistrée.");
}
