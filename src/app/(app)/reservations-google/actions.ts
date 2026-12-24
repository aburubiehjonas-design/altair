"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { GoogleError } from "@/lib/google/business";
import { publicOrigin } from "@/lib/http/public-origin";
import { getOnlineSettings, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { placeGoogleButton } from "@/lib/services/marketing/google-booking-button";
import {
  ReservationError,
  closeDays,
  createDefaultServices,
  removeException,
  saveService,
  setReservationStatus,
} from "@/lib/services/reservations/reservations";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { pluriel } from "@/lib/format/pluriel";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATH = "/reservations-google";
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReservationError || e instanceof GoogleError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[réservations google]", e);
  return { status: "error", message: "Erreur technique : rien n'a été changé." };
}

/** Ouvrir ou fermer la page de réservation (les autres réglages restent tels quels). */
export async function openPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  const establishmentId = str(f, "establishmentId"),
    enabled = str(f, "enabled") === "1";
  try {
    const cur = await getOnlineSettings(s.ctx, establishmentId);
    await saveOnlineSettings(s.ctx, {
      establishmentId,
      enabled,
      maxCovers: str(f, "maxCovers") || String(cur.maxCovers),
      autoConfirm: str(f, "autoConfirm") === "1",
      leadMinutes: str(f, "leadMinutes") || String(cur.leadMinutes),
      days: str(f, "days") || String(cur.days),
      message: f.has("message") ? str(f, "message") : cur.message,
      // Case montrée à ceux qui peuvent traiter ces demandes (page Groupes) ; sinon le réglage ne bouge pas.
      groups: hasPermission(s.ctx, "quotes.manage") ? str(f, "groups") === "1" : cur.groups,
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: enabled ? "Page de réservation ouverte." : "Page de réservation fermée." };
}

export async function servicesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  try {
    const cap = Number.parseInt(str(f, "serviceCapacity"), 10);
    if (!Number.isInteger(cap) || cap < 1 || cap > 5000)
      return { status: "error", message: "Indiquez le nombre de couverts par service (1 à 5 000)." };
    await createDefaultServices(s.ctx, str(f, "establishmentId"), { serviceCapacity: cap });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Services Midi et Soir créés." };
}

export async function googleButtonAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let r;
  try {
    r = await placeGoogleButton(s.ctx, str(f, "establishmentId"), publicOrigin(await headers()));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return {
    status: "success",
    message:
      r.action === "ok"
        ? "Le bouton était déjà sur votre fiche Google."
        : "Bouton posé sur votre fiche Google. Google peut mettre quelques heures à l'afficher.",
  };
}

const ROW_STATUSES = ["confirmee", "annulee", "arrivee", "no_show"] as const;
const CANCEL_REASON = "Refusée ou annulée par le restaurant";

/** Répondre à une demande, annuler, ou noter la venue du client. */
export async function reservationStatusAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.manage");
  const status = str(f, "status");
  if (!(ROW_STATUSES as readonly string[]).includes(status))
    return { status: "error", message: "Action inconnue : rechargez la page." };
  let r;
  try {
    r = await setReservationStatus(s.ctx, str(f, "id"), status as (typeof ROW_STATUSES)[number], {
      notify: true,
      // Motif obligatoire pour une annulation (historique) : il manquait, « Refuser » échouait toujours (C04-037).
      reason: status === "annulee" ? CANCEL_REASON : null,
    });
  } catch (e) {
    return fail(e);
  }
  if (r.emailed || r.waitlistOffered) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath(PATH);
  return { status: "success", message: r.emailed ? "Fait · e-mail envoyé au client." : "Fait." };
}

/** Ajouter ou modifier un service (jours, horaires, capacité) : formulaire de la page Réservations Google. */
export async function saveServiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  const id = str(f, "id") || null;
  try {
    await saveService(s.ctx, id, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      weekdays: f.getAll("weekday").map(Number),
      firstTime: str(f, "firstTime"),
      lastTime: str(f, "lastTime"),
      slotMinutes: str(f, "slotMinutes"),
      slotCapacity: str(f, "slotCapacity"),
      serviceCapacity: str(f, "serviceCapacity"),
      durationMinutes: str(f, "durationMinutes"),
      active: str(f, "active") !== "0",
    } as never);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: id ? "Service enregistré." : "Service ajouté." };
}

/** Ferme la réservation en ligne un jour ou une période. */
export async function closeDaysAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  let r;
  try {
    r = await closeDays(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        from: str(f, "from"),
        to: str(f, "to"),
        serviceId: str(f, "serviceId"),
        note: str(f, "note"),
      },
      todayParis(),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  const done = r.closed ? `${pluriel(r.closed, "jour fermé", "jours fermés")} à la réservation.` : "Déjà fermé.";
  return {
    status: "success",
    message: r.booked
      ? `${done} Attention : ${pluriel(r.booked, "réservation déjà prise", "réservations déjà prises")} sur ces dates, à prévenir ou à annuler.`
      : done,
  };
}

export async function reopenDayAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  try {
    await removeException(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Jour rouvert." };
}
