"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readSessionToken, requestMeta, requirePage, setAdminReturnCookie, setSessionCookie } from "@/lib/auth/session";
import { getSession, keepAdminSessionUntil } from "@/lib/services/core/auth";
import {
  cancelClientDeletion,
  deleteClient,
  deleteClientNow,
  renameClient,
  setEstablishmentStyle,
  startAssistance,
} from "@/lib/services/platform/platform-admin";
import {
  PlatformAccessError,
  PlatformActionError,
  isPlatformAdmin,
  reactivateOrganization,
  setPlatformMailOrganization,
  setSignupOpen,
  suspendOrganization,
} from "@/lib/services/platform/platform";
import { platformMailOrganizationId } from "@/lib/services/platform/platform-settings";
import { MemberError } from "@/lib/services/account/members-commun";
import { transferOwnershipByAltair } from "@/lib/services/account/members-transfert";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { setClientModules } from "@/lib/services/platform/platform-accounts";
import { setOrganizationSuppliers } from "@/lib/services/platform/platform-catalog";
import { allowDespiteDebt, clearBillingAlert, setFreeUntil } from "@/lib/services/billing/billing-admin";
import { openOfferToMembers } from "@/lib/services/billing/billing-run";
import { pluriel } from "@/lib/format/pluriel";
import { setCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import type { FormState } from "@/components/ui/action-form";
import { adminCodeError } from "./admin-code";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";

/** Chaque action relit le droit en base ; un compte qui n'est pas administrateur de la plateforme reçoit « introuvable ». */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  console.error("[plateforme]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function setSignupOpenAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  const open = f.get("open") === "1";
  try {
    const r = await setSignupOpen(a.userId, open, a.meta);
    if (!r.changed) {
      revalidatePath("/plateforme/site");
      return {
        status: "success",
        message: `Rien n'a changé : les inscriptions étaient déjà ${open ? "ouvertes" : "fermées"}.`,
      };
    }
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme/site");
  return {
    status: "success",
    message: open
      ? "Inscriptions ouvertes : de nouveaux restaurants peuvent créer leur compte."
      : "Inscriptions fermées : la page d'inscription l'indique aux visiteurs.",
  };
}

/** Offre payante : les membres déjà inscrits reçoivent l'offre de lancement et un e-mail d'information. */
export async function openOfferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  let r: Awaited<ReturnType<typeof openOfferToMembers>>;
  try {
    r = await openOfferToMembers(
      a.userId,
      a.meta,
      undefined,
      undefined,
      String(f.get("organizationId") ?? "") || undefined,
    );
  } catch (e) {
    return fail(e);
  }
  if (r.mails && r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
  revalidatePath("/plateforme", "layout");
  return {
    status: "success",
    message: `Offre de lancement donnée à ${pluriel(r.members, "membre")}, ${pluriel(r.mails, "e-mail")} en cours d'envoi.`,
  };
}

async function billingGesture(
  f: FormData,
  message: string,
  run: (adminId: string, organizationId: string, meta: { ip: string | null }) => Promise<void>,
): Promise<FormState> {
  const a = await admin();
  try {
    await run(a.userId, String(f.get("organizationId") ?? ""), a.meta);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message };
}

/** Offre payante : fin de la période gratuite d'un membre, choisie par le fondateur. */
export async function setFreeUntilAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  return billingGesture(f, "Période gratuite modifiée.", (id, org, meta) =>
    setFreeUntil(id, org, String(f.get("until") ?? ""), meta),
  );
}

export async function allowDespiteDebtAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return billingGesture(f, "Ce compte peut maintenant s'abonner.", allowDespiteDebt);
}

export async function clearBillingAlertAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return billingGesture(f, "Noté.", clearBillingAlert);
}

export async function changeOwnerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  return uneSeuleFois(f, a.userId, async () => {
    const refused = await adminCodeError(a.userId, f, a.meta);
    if (refused) return refused;
    const organizationId = String(f.get("organizationId") ?? "");
    try {
      const r = await transferOwnershipByAltair(
        a.userId,
        { organizationId, userId: String(f.get("userId") ?? ""), reason: String(f.get("motif") ?? "") },
        a.meta,
      );
      deliverAfterResponse(organizationId);
      revalidatePath("/plateforme", "layout");
      return { status: "success", message: `${r.name} est maintenant propriétaire. L'ancien devient administrateur.` };
    } catch (e) {
      if (e instanceof MemberError) return { status: "error", message: e.message };
      return fail(e);
    }
  });
}

export async function suspendOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  try {
    const r = await suspendOrganization(a.userId, String(f.get("organizationId") ?? ""), {
      ...a.meta,
      reason: String(f.get("reason") ?? ""),
      notify: f.get("notify") === "1",
      onMailQueued: deliverAfterResponse,
    });
    revalidatePath("/plateforme", "layout");
    if (!r.changed) return { status: "success", message: "Ce client était déjà suspendu : rien n'a changé." };
    return {
      status: "success",
      message:
        f.get("notify") !== "1"
          ? "Client suspendu, sans e-mail."
          : r.emailed
            ? "Client suspendu. Le propriétaire est prévenu par e-mail."
            : "Client suspendu, mais aucun e-mail n'a pu partir (pas de boîte d'envoi) : prévenez le propriétaire vous-même.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function reactivateOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    const r = await reactivateOrganization(a.userId, String(f.get("organizationId") ?? ""), a.meta);
    revalidatePath("/plateforme", "layout");
    return {
      status: "success",
      message: r.changed ? "Client réactivé." : "Ce client était déjà actif : rien n'a changé.",
    };
  } catch (e) {
    return fail(e);
  }
}

export async function setPlatformMailAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  const id = String(f.get("organizationId") ?? "").trim();
  let changed: boolean;
  try {
    ({ changed } = await setPlatformMailOrganization(a.userId, id || null, a.meta));
  } catch (e) {
    return fail(e);
  }
  if (!changed) return { status: "success", message: "Rien n'a changé : ce choix était déjà enregistré." };
  revalidatePath("/plateforme/site");
  return {
    status: "success",
    message: id
      ? "Boîte d'envoi de la plateforme enregistrée."
      : (await platformMailOrganizationId())
        ? "Choix retiré : la boîte prévue par la configuration du serveur prend le relais."
        : "Boîte d'envoi retirée : l'inscription en ligne est indisponible tant qu'aucune boîte n'est choisie.",
  };
}

/**
 * Se connecter sur le compte d'un client (assistance) : la session de l'administrateur est gardée à part (cookie de retour),
 * la session d'assistance la remplace, puis ouverture de l'accueil du client. Bouton « Quitter » du bandeau pour revenir.
 */
export async function startAssistanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const own = await readSessionToken();
  const mine = own ? await getSession(own) : null;
  if (!own || !mine || mine.user.id !== a.userId)
    return { status: "error", message: "Session introuvable : reconnectez-vous." };
  let started: Awaited<ReturnType<typeof startAssistance>>;
  try {
    const userId = String(f.get("userId") ?? "").trim();
    started = await startAssistance(
      a.userId,
      String(f.get("organizationId") ?? ""),
      {
        ip: a.meta.ip,
        userAgent: (await requestMeta()).userAgent,
        reason: String(f.get("reason") ?? ""),
        fromToken: own,
      },
      userId || undefined,
    );
  } catch (e) {
    return fail(e);
  }
  // Session de l'administrateur gardée pendant l'assistance (AA-07 : 1 h sans activité sinon), dans la limite des 8 h.
  const kept = await keepAdminSessionUntil(own, started.expiresAt);
  await setAdminReturnCookie(own, kept ?? mine.session.expiresAt);
  await setSessionCookie(started.token, started.expiresAt);
  redirect("/");
}

export async function deleteClientAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  try {
    await deleteClient(
      a.userId,
      { organizationId: String(f.get("organizationId") ?? ""), confirmName: String(f.get("confirmName") ?? "") },
      a.meta,
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  redirect(`/plateforme/${String(f.get("organizationId") ?? "")}?suppression=1`);
}

/** Efface un client tout de suite, sans retour : code à 6 chiffres et nom retapé. */
export async function deleteClientNowAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const refused = await adminCodeError(a.userId, f, a.meta);
  if (refused) return refused;
  try {
    await deleteClientNow(
      a.userId,
      { organizationId: String(f.get("organizationId") ?? ""), confirmName: String(f.get("confirmName") ?? "") },
      a.meta,
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  redirect("/plateforme?supprime=1");
}

/** Annule la suppression programmée d'un client (AA-03) : rien n'a été effacé. */
export async function cancelClientDeletionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  let r: Awaited<ReturnType<typeof cancelClientDeletion>>;
  try {
    const organizationId = String(f.get("organizationId") ?? "");
    r = await cancelClientDeletion(a.userId, organizationId, a.meta);
    if (r.cancelled) deliverAfterResponse(organizationId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  return {
    status: "success",
    message: [
      r.cancelled ? "Suppression annulée : rien n'a été effacé." : "Aucune suppression n'était prévue.",
      r.suspended ? "Le client reste suspendu (« Réactiver » pour le rouvrir)." : "Le compte du client reste ouvert.",
    ].join(" "),
  };
}

/** Modules d'un client (audit 360° chantier 14) : ajoutés ou masqués à sa demande, sans rien effacer. */
export async function setClientModulesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    const r = await setClientModules(a.userId, String(f.get("organizationId") ?? ""), f.getAll("packs").map(String), {
      ...a.meta,
      seen: f.getAll("seen").map(String),
    });
    if (!r.changed) return { status: "success", message: "Aucun changement." };
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: "Modules enregistrés : le restaurant les voit dès sa prochaine page." };
}

export async function renameClientAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await renameClient(
      a.userId,
      { organizationId: String(f.get("organizationId") ?? ""), name: String(f.get("name") ?? "") },
      a.meta,
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Nom enregistré." };
}

/** Fournisseurs de la base Achats attribués à un client (v0.230) : tous, ou seulement ceux cochés. */
export async function setOrganizationSuppliersAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  if (!BASE_ACHATS_ACTIVE)
    return {
      status: "error",
      message: "Retiré : chaque restaurant gère lui-même ses fournisseurs et ses numéros client.",
    };
  const organizationId = String(f.get("organizationId") ?? "");
  const restricted = f.get("mode") === "selection";
  try {
    const r = await setOrganizationSuppliers(
      a.userId,
      organizationId,
      { restricted, supplierIds: f.getAll("supplierIds").map(String) },
      a.meta,
    );
    revalidatePath(`/plateforme/${organizationId}`);
    const parts = [
      restricted
        ? `${r.assigned} fournisseur${r.assigned > 1 ? "s" : ""} attribué${r.assigned > 1 ? "s" : ""}.`
        : "Tous les fournisseurs de la base.",
    ];
    if (r.suppliersAdded || r.pricesAdded)
      parts.push(
        `Ajoutés chez le client : ${r.suppliersAdded} fournisseur${r.suppliersAdded > 1 ? "s" : ""}, ${r.pricesAdded} prix.`,
      );
    if (r.suppliersRemoved)
      parts.push(
        `Retirés : ${r.suppliersRemoved} fournisseur${r.suppliersRemoved > 1 ? "s" : ""} (sauf ce qu'il a déjà utilisé ou modifié).`,
      );
    return { status: "success", message: parts.join(" ") };
  } catch (e) {
    return fail(e);
  }
}

/** Numéros client par établissement (v0.296) : champs « ref:<établissement>:<fournisseur> », case vide = retiré. */
export async function setCustomerRefsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  if (!BASE_ACHATS_ACTIVE)
    return {
      status: "error",
      message: "Retiré : chaque restaurant gère lui-même ses fournisseurs et ses numéros client.",
    };
  const organizationId = String(f.get("organizationId") ?? "");
  const entries = [...f.entries()]
    .filter(([k]) => k.startsWith("ref:"))
    .map(([k, v]) => {
      const [, establishmentId = "", supplierId = ""] = k.split(":");
      return { establishmentId, supplierId, customerRef: String(v) };
    });
  try {
    const r = await setCustomerRefs(a.userId, organizationId, entries, a.meta);
    revalidatePath(`/plateforme/${organizationId}`);
    return {
      status: "success",
      message: r.changed
        ? `${r.changed} numéro${r.changed > 1 ? "s" : ""} client enregistré${r.changed > 1 ? "s" : ""}.`
        : "Aucun changement.",
    };
  } catch (e) {
    return fail(e);
  }
}

/* Fonds d'affiche retirés avec Affichage (v0.519) : seul le type de restaurant reste, pour le ton des publications. */

/** Type de restaurant d'un établissement (ton des actualités Google). */
export async function setEstablishmentStyleAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  try {
    await setEstablishmentStyle(
      a.userId,
      { establishmentId: String(f.get("establishmentId") ?? ""), style: String(f.get("style") ?? "") },
      a.meta,
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: "Type enregistré." };
}
