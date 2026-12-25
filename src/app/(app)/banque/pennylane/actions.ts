"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PennylaneError } from "@/lib/pennylane/client";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { disconnectPennylane, savePennylaneToken, testPennylane } from "@/lib/services/finance/pennylane-connexion";
import { type KindSync } from "@/lib/services/finance/pennylane-commun";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import { diagnosePennylane } from "@/lib/services/finance/pennylane-diagnostic";
import { summarize } from "@/lib/pennylane/diagnostic";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof PennylaneError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[pennylane]", e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}
function summary(r: Partial<Record<string, KindSync>>): FormState {
  const parts = PENNYLANE_KINDS.map((k) => {
    const x = r[k.kind];
    return x ? (x.error ? `${k.label} : ${x.error}` : `${k.label} : ${x.count}`) : null;
  }).filter(Boolean);
  const anyOk = Object.values(r).some((x) => x && !x.error);
  return { status: anyOk ? "success" : "error", message: `Lecture terminée. ${parts.join(" · ")}` };
}
const refresh = () => {
  revalidatePath("/banque", "layout");
  revalidatePath("/connect");
};

export async function saveTokenAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const r = await savePennylaneToken(s.ctx, str(f, "establishmentId"), str(f, "token"));
    refresh();
    if (!r.ok && r.kept)
      return {
        status: "error",
        message: `Nouvelle clé non enregistrée, l'ancienne reste en place : ${r.error}`,
      };
    if (!r.ok) return { status: "error", message: `Clé enregistrée, mais Pennylane la refuse : ${r.error}` };
    // Vérification complète lancée seule (lot 0) : la page montre ce qui arrive et ce qui manque.
    try {
      await diagnosePennylane(s.ctx, str(f, "establishmentId"), todayParis());
      refresh();
    } catch (e) {
      console.error("[pennylane] diagnostic", e);
    }
    if (r.background)
      return {
        status: "success",
        message: `Connecté à ${r.companyName ?? "Pennylane"}. Première lecture en cours : elle peut prendre quelques minutes, rechargez la page ensuite.`,
      };
    return r.synced
      ? { ...summary(r.synced), message: `Connecté à ${r.companyName ?? "Pennylane"}. ${summary(r.synced).message}` }
      : { status: "success", message: "Connecté." };
  } catch (e) {
    return fail(e);
  }
}

export async function syncAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("bank.manage");
  try {
    // FIN-03 : une lecture complète peut dépasser la minute (limite du serveur web) : au-delà de 40 s, elle continue
    // en arrière-plan et la page le dit, au lieu d'une erreur technique.
    const run = syncPennylane(s.ctx, str(f, "establishmentId"));
    const r = await Promise.race([run, new Promise<null>((ok) => setTimeout(() => ok(null), 40_000))]);
    if (r === null) {
      run.catch((e) => console.error("[pennylane] lecture manuelle", e));
      return {
        status: "success",
        message: "Lecture longue : elle continue en arrière-plan. Rechargez la page dans quelques minutes.",
      };
    }
    refresh();
    return summary(r);
  } catch (e) {
    return fail(e);
  }
}

export async function testAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const r = await testPennylane(s.ctx, str(f, "establishmentId"));
    refresh();
    return r.ok
      ? { status: "success", message: `Accès vérifié : ${r.companyName ?? "société Pennylane"}.` }
      : { status: "error", message: r.error ?? "Échec du test." };
  } catch (e) {
    return fail(e);
  }
}

export async function diagnoseAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const d = await diagnosePennylane(s.ctx, str(f, "establishmentId"), todayParis());
    refresh();
    const x = summarize(d);
    return {
      status: x.blocking ? "error" : "success",
      message: `${pluriel(x.ok, "donnée")} sur ${pluriel(x.total, "reçue")}.`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function disconnectAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  const establishmentId = str(f, "establishmentId");
  let deleted: number;
  try {
    deleted = (await disconnectPennylane(s.ctx, establishmentId)).recordsDeleted;
  } catch (e) {
    return fail(e);
  }
  refresh();
  // Le formulaire de déconnexion disparaît une fois Pennylane déconnecté : le message est affiché par la page.
  redirect(`/banque/pennylane?e=${encodeURIComponent(establishmentId)}&efface=${deleted}`);
}
