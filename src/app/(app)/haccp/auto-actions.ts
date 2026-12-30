"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  createSensor,
  rotateSensorToken,
  setSensorArchived,
  simulateSensorReading,
} from "@/lib/services/haccp/haccp-sensors";
import {
  closeCorrectiveAction,
  decideCorrectiveAction,
  reportCorrectiveAction,
} from "@/lib/services/haccp/haccp-corrective";
import { solderCongesOublies } from "@/lib/services/haccp/haccp-conges-oublies";
import { closeFalseReadingGaps } from "@/lib/services/haccp/haccp-false-gaps";
import { pluriel } from "@/lib/format/pluriel";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp auto]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const TOKEN_LABEL =
  "Clé de la sonde, montrée une seule fois : à coller dans la passerelle de la sonde (en-tête Authorization: Bearer …).";

export async function createSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  // La clé n'est montrée qu'une fois : après une coupure, le second envoi la rend au lieu de créer une autre sonde (C01-613).
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    let r: Awaited<ReturnType<typeof createSensor>>;
    try {
      r = await createSensor(s.ctx, {
        equipmentId: str(f, "equipmentId"),
        name: str(f, "name"),
        keepEveryMinutes: str(f, "keepEveryMinutes") || "15",
      });
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    return { status: "success", message: `Sonde « ${r.sensor.name} » ajoutée.`, link: r.token, linkLabel: TOKEN_LABEL };
  });
}

export async function rotateSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let token: string;
  try {
    token = await rotateSensorToken(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: "Nouvelle clé créée : l'ancienne ne fonctionne plus. Collez la nouvelle dans la passerelle.",
    link: token,
    linkLabel: TOKEN_LABEL,
  };
}

export async function archiveSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  const archived = f.get("archived") === "1";
  try {
    await setSensorArchived(s.ctx, str(f, "id"), archived);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: archived ? "Sonde archivée : ses mesures sont refusées." : "Sonde réactivée." };
}

export async function simulateSensorAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let r: Awaited<ReturnType<typeof simulateSensorReading>>;
  try {
    r = await simulateSensorReading(s.ctx, str(f, "id"), str(f, "temperature"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: !r.stored
      ? "Mesure reçue, non conservée (une mesure conforme par intervalle)."
      : r.conform
        ? "Mesure conforme enregistrée comme relevé."
        : "Mesure hors plage enregistrée : action corrective ouverte au registre.",
  };
}

export async function closeCorrectiveActionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let closed = false;
  try {
    ({ closed } = await closeCorrectiveAction(s.ctx, str(f, "id"), {
      immediateAction: str(f, "immediateAction") || null,
      actionTaken: str(f, "actionTaken"),
    }));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: closed ? "Écart clos et tracé." : "Envoyé au responsable : il validera l'action.",
  };
}

export async function decideCorrectiveActionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  const decision = str(f, "decision") === "refuser" ? "refuser" : "valider";
  try {
    await decideCorrectiveAction(s.ctx, str(f, "id"), decision, str(f, "note"), undefined, str(f, "lue") || null);
  } catch (e) {
    // Proposition changée entre-temps : la page montre la nouvelle, avec le motif du refus.
    revalidatePath("/haccp", "layout");
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: decision === "valider" ? "Écart validé et clos." : "Action refusée : l'écart reste à traiter.",
  };
}

export async function reportCorrectiveActionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await reportCorrectiveAction(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        title: str(f, "title"),
        detail: str(f, "detail"),
      });
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    return { status: "success", message: "Écart enregistré au registre des actions correctives." };
  });
}

/** C01-058 : écarts « relevés incomplets » ouverts à tort, clos ensemble avec l'explication. */
export async function closeFalseGapsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let n: number;
  try {
    n = await closeFalseReadingGaps(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: n ? `${pluriel(n, "écart clos", "écarts clos")} avec l'explication.` : "Aucun écart ouvert à tort.",
  };
}

/** Appli HACCP, tour 163 : jours sans rien au registre, reconnus fermés d'un geste ; leurs écarts sont clos ensemble. */
export async function closeForgottenLeaveAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let n: number;
  try {
    n = await solderCongesOublies(s.ctx, str(f, "establishmentId"), { from: str(f, "from"), to: str(f, "to") });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: `Fermeture notée, ${pluriel(n, "écart clos", "écarts clos")}.` };
}
