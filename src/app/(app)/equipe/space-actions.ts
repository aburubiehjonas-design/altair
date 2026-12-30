"use server";
import { DomainError } from "@/lib/errors";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import {
  EMPLOYEE_ACCESS_KINDS,
  type EmployeeAccessKind,
  grantEmployeeAccess,
  revokeEmployeeAccess,
  setEmployeeAccessParts,
  setEmployeePassword,
} from "@/lib/services/team/employee-acces";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { decideAbsenceRequest } from "@/lib/services/team/employee-demandes";
import { deleteEmployeeFile, uploadEmployeeFileDetailed } from "@/lib/services/team/employee-fichiers";
import { postSickNote } from "@/lib/services/team/arrets-envoyes";
import { plannedText } from "@/lib/team/absence-overlap";
import { sickDatesText } from "@/lib/team/arrets";
import { mailEmployeeFile } from "@/lib/services/team/papiers-depart";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { postedAbsencesText } from "@/lib/team/planning";
import { describeParts } from "@/lib/team/access-parts";
import { publicOrigin } from "@/lib/http/public-origin";
import type { FormState } from "@/components/ui/action-form";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[équipe, espace salarié]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const accessKind = (v: string): EmployeeAccessKind =>
  (EMPLOYEE_ACCESS_KINDS as readonly string[]).includes(v) ? (v as EmployeeAccessKind) : "staff";
/** Cases cochées (« parts ») ; ancien champ unique « kind » accepté. */
const accessInput = (f: FormData): EmployeeAccessKind | string[] =>
  f.has("kind") && !f.has("parts") ? accessKind(str(f, "kind")) : f.getAll("parts").map(String);

/** Adresse publique du site pour le lien d'invitation (variable d'environnement, sinon l'hôte de la requête). */
async function origin() {
  return publicOrigin(await headers());
}

export async function grantAccessAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    const id = str(f, "employeeId");
    try {
      const r = await grantEmployeeAccess(s.ctx, id, undefined, accessInput(f), str(f, "password"), str(f, "shown"));
      revalidatePath(`/equipe/${id}`);
      // Invitation et e-mails d'installation des applications (un par accès, v0.256) : envoyés tout de suite.
      deliverAfterResponse(s.ctx.organizationId);
      if (r.reason === "password")
        return {
          status: "success",
          message: `Accès ouvert avec le mot de passe choisi. Donnez au salarié son e-mail et ce mot de passe.${
            "appMails" in r && r.appMails
              ? " Il reçoit par e-mail, pour chaque accès, le lien de l'application à installer sur son téléphone."
              : ""
          }`,
        };
      if (!r.token)
        return {
          status: "success",
          message:
            r.reason === "shared_pending"
              ? "Accès ouvert. Ce compte n'est pas encore activé et a accès à une autre organisation : la personne choisit son mot de passe via « mot de passe oublié » sur la page de connexion."
              : "Accès ouvert. Ce compte existe déjà : la personne se connecte avec son mot de passe habituel.",
        };
      return {
        status: "success",
        message: r.emailed
          ? "Accès ouvert. Le lien a été envoyé au salarié par e-mail ; vous pouvez aussi le lui transmettre vous-même :"
          : "Accès ouvert. Transmettez ce lien au salarié (SMS, messagerie) : il y choisit son mot de passe.",
        link: `${await origin()}/bienvenue#jeton=${r.token}`,
      };
    } catch (e) {
      return fail(e);
    }
  });
}

/** Nouveau mot de passe choisi par le responsable (oubli ou première connexion du salarié). */
export async function setPasswordAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    const r = await setEmployeePassword(s.ctx, id, str(f, "password"));
    if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return {
    status: "success",
    message: "Mot de passe enregistré. Donnez-le au salarié : il se connecte avec son e-mail et ce mot de passe.",
  };
}

export async function accessKindAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  let parts;
  try {
    parts = await setEmployeeAccessParts(s.ctx, id, accessInput(f), undefined, str(f, "shown"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  deliverAfterResponse(s.ctx.organizationId);
  return {
    status: "success",
    message: `Accès enregistrés : ${describeParts(parts)}. Chaque accès ajouté envoie au salarié le lien de son application par e-mail.`,
  };
}

export async function revokeAccessAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    await revokeEmployeeAccess(s.ctx, id);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Accès retiré : la personne ne peut plus se connecter à votre organisation." };
}

export async function uploadFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    const id = str(f, "employeeId");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier." };
    let r: Awaited<ReturnType<typeof uploadEmployeeFileDetailed>>;
    try {
      r = await uploadEmployeeFileDetailed(s.ctx, id, {
        category: str(f, "category"),
        title: str(f, "title"),
        period: str(f, "period"),
        fileName: file.name,
        bytes: await octetsRecus(file),
        visibleToEmployee: f.get("hidden") !== "on",
        announce: true,
      });
    } catch (e) {
      return fail(e);
    }
    revalidatePath(`/equipe/${id}`);
    // Doublon exact : signalé, jamais bloquant.
    const dup = r.duplicate;
    const note = !dup
      ? ""
      : "hidden" in dup
        ? " Ce fichier est identique à un fichier déjà déposé que vous ne pouvez pas consulter."
        : ` Ce fichier est identique à « ${dup.title} », déjà déposé.`;
    const told =
      r.notice === "prevenu"
        ? " Le salarié est prévenu dans son espace."
        : r.notice === "sans_acces"
          ? " Cette personne n'a pas accès à son espace : touchez « Envoyer par e-mail » à côté du document, ou remettez-le vous-même."
          : "";
    return { status: "success", message: `Fichier déposé.${note}${told}` };
  });
}

/** Document du dossier envoyé en pièce jointe à une personne sans accès à Mon planning (tour 190). */
export async function mailFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    let to: string;
    try {
      ({ to } = await mailEmployeeFile(s.ctx, str(f, "fileId"), str(f, "to")));
    } catch (e) {
      return fail(e);
    }
    deliverAfterResponse(s.ctx.organizationId);
    revalidatePath(`/equipe/${str(f, "employeeId")}`);
    return { status: "success", message: `Document envoyé à ${to}.` };
  });
}

export async function deleteFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await deleteEmployeeFile(s.ctx, str(f, "fileId"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${str(f, "employeeId")}`);
  return { status: "success", message: "Fichier supprimé." };
}

export async function decideRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const accept = str(f, "decision") === "accept";
  let kept = "",
    tell = "";
  try {
    const r = await decideAbsenceRequest(s.ctx, str(f, "id"), accept, str(f, "note"), undefined, {
      holidaysOff: str(f, "holidaysOff") === "1",
    });
    if (r.kept.length) kept = ` Déjà posé et gardé : ${postedAbsencesText(r.kept)}.`;
    if (r.notTold)
      tell = ` ${
        {
          limite: "L'e-mail de réponse n'est pas parti (limite d'envoi atteinte)",
          sans_email: "Le salarié n'a ni accès à ALTAIR ni adresse e-mail sur sa fiche",
          envoi: "L'e-mail de réponse n'a pas pu partir",
        }[r.notTold]
      } : prévenez-le vous-même.`;
  } catch (e) {
    // Annulée ou traitée entre-temps : la liste le montre, au lieu de garder les deux boutons.
    if (e instanceof SpaceError && e.code === "conflit") revalidatePath("/equipe/demandes");
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/equipe/demandes");
  revalidatePath("/planning");
  return {
    status: "success",
    message: accept ? `Demande acceptée : l'absence est posée au planning.${kept}${tell}` : `Demande refusée.${tell}`,
  };
}

/** Arrêt envoyé par le salarié : posé au planning avec ses dates (tour 201). */
export async function postSickNoteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    const r = await postSickNote(s.ctx, { employeeId: id, fileId: str(f, "fileId"), kind: str(f, "kind") });
    revalidatePath(`/equipe/${id}`);
    revalidatePath("/planning");
    deliverAfterResponse(s.ctx.organizationId);
    return {
      status: "success",
      message: `Absence au planning. ${sickDatesText(r.dates)}.${r.shifts.length ? ` À confier à quelqu'un d'autre : ${plannedText(r.shifts)}.` : ""}`,
    };
  } catch (e) {
    return fail(e);
  }
}
