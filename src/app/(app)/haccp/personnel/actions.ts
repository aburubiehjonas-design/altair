"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { requestMeta, refusPrenom, requirePage } from "@/lib/auth/session";
import {
  addHygieneProof,
  personneDejaConnue,
  setHygieneRenewal,
  signHygieneRules,
} from "@/lib/services/haccp/haccp-personnel";
import { createEmployee } from "@/lib/services/team/team";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import { TeamError } from "@/lib/services/team/team-commun";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { toHygieneError } from "../hygiene-errors";
import { asForm } from "@/lib/web/action-args";
import { messageSigne } from "@/lib/web/message-signe";
import { str } from "@/app/(app)/haccp/champ";

export async function addHygieneProofAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let withFile = false;
    try {
      const photo = f.get("photo");
      const file =
        photo instanceof File && photo.size > 0
          ? { fileName: photo.name || "attestation.jpg", bytes: await octetsRecus(photo) }
          : null;
      withFile = file !== null;
      await addHygieneProof(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          employeeId: str(f, "employeeId"),
          proof: str(f, "proof") || undefined,
          provider: str(f, "provider"),
          doneOn: str(f, "doneOn"),
          renewYears: str(f, "renewYears") || "0",
          renewOn: str(f, "renewOn"),
        },
        file,
      );
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp", "layout");
    return {
      status: "success",
      message: withFile
        ? "Attestation enregistrée. Elle est aussi rangée dans les documents du salarié."
        : "Attestation enregistrée, sans document joint.",
    };
  });
}

export async function setHygieneRenewalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let change: boolean;
  try {
    change = await setHygieneRenewal(
      s.ctx,
      str(f, "establishmentId"),
      str(f, "trainingId"),
      str(f, "validUntil") || null,
    );
  } catch (e) {
    return toHygieneError(e);
  }
  // C01-348 : « Rappel retiré » s'affichait alors qu'aucun rappel n'existait.
  if (!change && !str(f, "validUntil"))
    return { status: "error", message: "Choisissez la date du rappel : il n'y en a pas encore." };
  revalidatePath("/haccp", "layout");
  return { status: "success", message: str(f, "validUntil") ? "Rappel enregistré." : "Rappel retiré." };
}

export async function signHygieneRulesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  // Coupure après la signature : le second envoi ne signe pas une deuxième fois au registre (C01-612).
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    let name = "";
    try {
      ({ name } = await signHygieneRules(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          employeeId: str(f, "employeeId"),
          drawing: str(f, "drawing"),
          agreed: f.get("agreed") === "1",
        },
        await requestMeta(),
      ));
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp", "layout");
    // Retour direct à la liste : la personne suivante touche son nom (aucune étape de plus).
    redirect(
      `/haccp/personnel?e=${encodeURIComponent(str(f, "establishmentId"))}&signe=${encodeURIComponent(messageSigne(s.user.id, `Merci ${name.slice(0, 80)} : règles signées.`))}`,
      RedirectType.replace,
    );
  });
}

/** Prénom de la tablette, ajouté depuis le HACCP : un restaurant qui n'a que ce module n'ouvre pas la page Équipe (tour 27). */
export async function ajouterPersonneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("team.manage");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let prenom: string;
    try {
      const connue = await personneDejaConnue(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        firstName: str(f, "firstName"),
        birthName: str(f, "birthName"),
      });
      if (connue) return { status: "error", message: connue };
      prenom = (
        await createEmployee(s.ctx, {
          establishmentId: str(f, "establishmentId"),
          firstName: str(f, "firstName"),
          birthName: str(f, "birthName"),
          team: str(f, "team"),
        } as Parameters<typeof createEmployee>[1])
      ).firstName;
    } catch (e) {
      return e instanceof TeamError ? { status: "error", message: e.message } : toHygieneError(e);
    }
    revalidatePath("/haccp", "layout");
    return { status: "success", message: `${prenom} est dans l'équipe : son prénom apparaît sur la tablette.` };
  });
}

/** Retirée par erreur, ou de retour : même fiche, avec ses attestations et signatures. Son accès à ALTAIR reste fermé. */
export async function remettrePersonneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("team.manage");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("team.manage");
  try {
    await setEmployeeArchived(s.ctx, str(f, "employeeId"), false);
  } catch (e) {
    return e instanceof TeamError ? { status: "error", message: e.message } : toHygieneError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "De retour dans l'équipe : son prénom apparaît sur la tablette." };
}

/** Départ d'une personne : son prénom quitte la tablette, ses relevés et signatures restent. */
export async function retirerPersonneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("team.manage");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("team.manage");
  try {
    await setEmployeeArchived(s.ctx, str(f, "employeeId"), true);
  } catch (e) {
    return e instanceof TeamError ? { status: "error", message: e.message } : toHygieneError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Personne retirée de l'équipe. Ses relevés et signatures sont gardés." };
}
