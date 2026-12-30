"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { pluriel } from "@/lib/format/pluriel";
import { addPass, deletePass, reviewPass } from "@/lib/services/team/transport";
import { sendTransportRequests } from "@/lib/services/team/transport-relances";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const PATHS = ["/rh/transports", "/rh/fin-de-mois", "/rh"];

async function run(fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>): Promise<FormState> {
  const s = await requirePage("team.manage");
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
    if (e instanceof DomainError) return { status: "error", message: e.message };
    console.error("[rh/transports]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  for (const p of PATHS) revalidatePath(p);
  return { status: "success", message };
}

/** Ajouter un abonnement depuis la direction (justificatif facultatif, « vérifié » si coché). */
export async function addPassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(async (ctx) => {
      const file = f.get("file");
      const r = await addPass(
        ctx,
        str(f, "employeeId"),
        {
          kind: str(f, "kind") as never,
          operator: str(f, "operator") || null,
          amount: str(f, "amount"),
          coverStart: str(f, "coverStart"),
          coverEnd: str(f, "coverEnd"),
          employerRatePct: str(f, "rate") || "50",
          verified: f.get("verified") === "on",
        },
        file instanceof File && file.size ? { fileName: file.name, bytes: await octetsRecus(file) } : null,
      );
      return r.duplicateFile ? "Enregistré. Attention : ce fichier avait déjà été déposé." : "Abonnement enregistré.";
    }),
  );
}

/** Valider un justificatif (prix, dates et taux corrigeables au passage). */
export async function validatePassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    const changes = Object.fromEntries(
      (["amount", "coverStart", "coverEnd"] as const).map((k) => [k, str(f, k)]).filter(([, v]) => v),
    );
    const rate = str(f, "rate");
    await reviewPass(ctx, str(f, "passId"), {
      accept: true,
      changes: { ...changes, ...(rate ? { employerRatePct: rate } : {}) },
    });
    return "Justificatif validé : il compte dans la paie du mois.";
  });
}

export async function refusePassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await reviewPass(ctx, str(f, "passId"), { accept: false, reason: str(f, "reason") });
    return "Justificatif refusé : le salarié voit le motif.";
  });
}

export async function deletePassAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    await deletePass(ctx, str(f, "passId"));
    return "Abonnement supprimé.";
  });
}

/** Relancer : un salarié (bouton de la ligne) ou tous ceux à qui il manque un justificatif. */
export async function sendRequestsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(async (ctx) => {
    const one = str(f, "employeeId");
    const r = await sendTransportRequests(
      ctx,
      str(f, "establishmentId"),
      str(f, "month"),
      todayParis(),
      one ? [one] : undefined,
    );
    const without = !r.noAccess
      ? ""
      : one
        ? "Ce salarié n'a pas encore l'appli : demandez-lui son justificatif, ou donnez-lui l'accès depuis sa fiche."
        : `${pluriel(r.noAccess, "salarié n'a", "salariés n'ont")} pas encore l'appli : demandez le justificatif directement.`;
    if (!r.sent && !r.skipped) return without || "Personne à relancer.";
    const said = !r.sent
      ? "Déjà demandé ce mois-ci : pas de nouvelle relance."
      : r.sent === 1
        ? "Demande envoyée dans l'appli du salarié."
        : `${r.sent} demandes envoyées dans l'appli des salariés.`;
    return [said, without].filter(Boolean).join(" ");
  });
}
