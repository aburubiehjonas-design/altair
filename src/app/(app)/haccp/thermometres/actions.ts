"use server";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  addThermometer,
  cancelThermometerCheck,
  recordThermometerCheck,
  restoreThermometer,
  retireThermometer,
} from "@/lib/services/haccp/haccp-thermometers";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

export type ThermoCheckState = FormState & { conform?: boolean; deviation?: string; measured?: string };

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[thermometres]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const fmt = (v: string) => `${v.replace(".", ",").replace(/^-/, "−")} °C`;

/** Vérification dans l'eau glacée. Sur la tablette partagée, la personne qui vérifie est obligatoire. */
export async function checkThermometerAction(_p: ThermoCheckState, f: FormData): Promise<ThermoCheckState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  if (s.tablet && !str(f, "performedBy").trim())
    return { status: "error", message: "Touchez le prénom de la personne qui vérifie." };
  try {
    const r = await uneSeuleFois(f, s.ctx.userId, () =>
      recordThermometerCheck(s.ctx, {
        thermometerId: str(f, "thermometerId"),
        measured: str(f, "measured"),
        action: str(f, "action"),
        comment: str(f, "comment"),
        performedBy: str(f, "performedBy"),
      }),
    );
    revalidatePath("/haccp", "layout");
    return {
      status: "success",
      conform: r.conform,
      deviation: r.deviation,
      measured: r.measured,
      message: r.conform
        ? `${fmt(r.measured)} : fiable`
        : r.action === "remplace"
          ? `${fmt(r.measured)} : vérifiez le neuf`
          : r.action === "retire"
            ? `${fmt(r.measured)} : retiré`
            : `${fmt(r.measured)} : revérifiez après recalage`,
    };
  } catch (e) {
    return toError(e);
  }
}

export async function addThermometerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await refuserHomonyme(s.ctx, {
        quoi: "thermometre",
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
      });
      await addThermometer(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
        kind: str(f, "kind") as "sonde",
      });
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    return { status: "success", message: "Ajouté" };
  });
}

export async function retireThermometerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await retireThermometer(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Thermomètre retiré (ses vérifications restent au registre)." };
}

export async function restoreThermometerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await restoreThermometer(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Thermomètre remis dans la liste, avec ses vérifications." };
}

export async function cancelThermometerCheckAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelThermometerCheck(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Vérification annulée (elle reste visible avec le motif)." };
}
