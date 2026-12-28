"use server";
import { JOUR_TROP_LOIN, jourTropLoin } from "@/lib/format/date-lointaine";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { GoogleError } from "@/lib/google/business";
import { publicOrigin } from "@/lib/http/public-origin";
import { fitPlacesToGroups } from "@/lib/services/reservations/reservations-groupes";
import { refuseClosedDay } from "@/lib/services/reservations/reservations-fermetures";
import { getOnlineSettings, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { siteBase } from "@/lib/reservations/self-cancel";
import { siteBookingUrl } from "@/lib/services/reservations/booking-channels";
import { placeGoogleButton, removeGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { ReservationError } from "@/lib/services/reservations/reservations-commun";
import {
  closeDays,
  createDefaultServices,
  listServices,
  removeExceptions,
  saveService,
} from "@/lib/services/reservations/reservations-services";
import {
  createReservation,
  getReservation,
  setReservationStatus,
  updateReservation,
} from "@/lib/services/reservations/reservations";
import { formatPhone } from "@/lib/contact";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { pluriel } from "@/lib/format/pluriel";
import { refreshCardsAfterResponse } from "@/lib/web/cartes-after";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { champsInchanges, fusionner } from "@/lib/web/saisie-fusion";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { parisInstant, phoneProblem, servicesOverlap, type ReservationSource } from "@/lib/reservations/rules";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATH = "/reservations-google";
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReservationError || e instanceof GoogleError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[réservations google]", e);
  return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
}

/** Ouvrir ou fermer la page de réservation (les autres réglages restent tels quels). */
export async function openPageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  const establishmentId = str(f, "establishmentId"),
    enabled = str(f, "enabled") === "1";
  let open;
  try {
    const cur = await getOnlineSettings(s.ctx, establishmentId);
    const saved = await saveOnlineSettings(
      s.ctx,
      {
        establishmentId,
        enabled,
        maxCovers: str(f, "maxCovers") || String(cur.maxCovers),
        autoConfirm: str(f, "autoConfirm") === "1",
        leadMinutes: str(f, "leadMinutes") || String(cur.leadMinutes),
        days: str(f, "days") || String(cur.days),
        message: f.has("message") ? str(f, "message") : cur.message,
        // Case montrée à ceux qui peuvent traiter ces demandes (page Groupes) ; sinon le réglage ne bouge pas.
        groups: hasPermission(s.ctx, "quotes.manage") ? str(f, "groups") === "1" : cur.groups,
      },
      { inchanges: champsInchanges(f) },
    );
    open = saved.onlineEnabled;
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: `Réglages enregistrés. Page de réservation ${open ? "ouverte" : "fermée"}.` };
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

export async function removeGoogleButtonAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let removed;
  try {
    removed = await removeGoogleButton(s.ctx, str(f, "establishmentId"), publicOrigin(await headers()));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return {
    status: "success",
    message: removed
      ? "Bouton retiré de votre fiche Google. Google peut mettre quelques heures à l'enlever."
      : "Le bouton n'était déjà plus sur votre fiche Google.",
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
    // Refus ou annulation : l'e-mail mène à la page de réservation ouverte ou à la plateforme choisie (C04-351).
    const again =
      status === "annulee"
        ? await getReservation(s.ctx, str(f, "id")).then(({ reservation: x }) =>
            siteBookingUrl(x.organizationId, x.establishmentId, siteBase()),
          )
        : null;
    r = await setReservationStatus(s.ctx, str(f, "id"), status as (typeof ROW_STATUSES)[number], {
      notify: true,
      bookingLink: again,
      vu: str(f, "vu") || undefined,
      // Motif obligatoire pour une annulation (historique) : il manquait, « Refuser » échouait toujours (C04-037).
      reason: status === "annulee" ? CANCEL_REASON : null,
    });
  } catch (e) {
    return fail(e);
  }
  if (r.emailed || r.waitlistOffered) deliverAfterResponse(s.ctx.organizationId);
  // Venue notée ou corrigée : la carte de fidélité rangée dans le téléphone du client suit (C04-069).
  const customerId = r.reservation.customerId;
  if (customerId) refreshCardsAfterResponse(s.ctx.organizationId, customerId);
  revalidatePath(PATH);
  const warn = r.overbooked.length ? ` Attention : ${r.overbooked.join(", ")}.` : "";
  // Réponse au client restée sans e-mail (aucune adresse, ou boîte non reliée) : « Fait. » le laissait croire prévenu (C04-281).
  const seen = str(f, "vu");
  const answer =
    r.reservation.startsAt > new Date() &&
    (status === "annulee" ||
      (status === "confirmee" && (seen === "annulee" || (seen === "en_attente" && !r.reservation.confirmationSentAt))));
  const call =
    answer && !r.emailed
      ? ` ALTAIR n'a pas prévenu le client${r.reservation.phone ? ` : appelez-le au ${formatPhone(r.reservation.phone)}` : ", qui n'a pas laissé de téléphone"}.`
      : "";
  return { status: "success", message: `${r.emailed ? "Fait · e-mail envoyé au client." : "Fait."}${call}${warn}` };
}

/** Ajouter ou modifier un service (jours, horaires, capacité) : formulaire de la page Réservations Google. */
export async function saveServiceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  const id = str(f, "id") || null;
  const autre = await changedByOther(
    s.ctx,
    { entityType: "reservation_service", entityId: id ?? "", action: "reservation_service.update" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  let doubles: string[];
  try {
    const row = await saveService(
      s.ctx,
      id,
      {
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
      } as never,
      undefined,
      champsInchanges(f),
    );
    const autres =
      row.active && hasPermission(s.ctx, "reservations.view") ? await listServices(s.ctx, row.establishmentId) : [];
    doubles = autres.filter((x) => x.id !== row.id && x.active && servicesOverlap(x, row)).map((x) => x.name);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return {
    status: "success",
    message: `${id ? "Service enregistré." : "Service ajouté."}${
      doubles.length ? ` Attention : mêmes heures que ${doubles.join(", ")}, les places s'additionnent.` : ""
    }`,
  };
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

/** Aligne les places en ligne sur les groupes du Club (C04-288). */
export async function fitGroupsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  const apart = str(f, "apart") === "1";
  let n;
  try {
    n = await fitPlacesToGroups(s.ctx, str(f, "establishmentId"), todayParis(), apart);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return {
    status: "success",
    message: !n
      ? "Déjà fait."
      : apart
        ? "C'est noté : les places en ligne restent entières."
        : `Places ajustées pour ${pluriel(n, "service")}. Pour revenir en arrière : Jours fermés à la réservation.`,
  };
}

export async function reopenDayAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  let n;
  try {
    n = (await removeExceptions(s.ctx, str(f, "ids").split(","))).length;
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: `${pluriel(n, "jour rouvert", "jours rouverts")}.` };
}

/** Champs communs à l'ajout et à la modification ; un téléphone illisible est refusé au lieu d'être perdu en silence. */
function bookingFields(f: FormData) {
  const day = str(f, "day"),
    phone = str(f, "phone").trim(),
    email = str(f, "email").trim();
  if (day < todayParis()) throw new ReservationError("Choisissez aujourd'hui ou une date à venir.");
  if (jourTropLoin(day, new Date()) && !champsInchanges(f).has("day")) throw new ReservationError(JOUR_TROP_LOIN);
  // Un ancien numéro mal noté n'empêche pas de changer l'heure ou le nombre de personnes.
  const souci = phone && !champsInchanges(f).has("phone") ? phoneProblem(phone) : null;
  if (souci) throw new ReservationError(souci);
  return {
    day,
    time: str(f, "time"),
    covers: str(f, "covers"),
    name: str(f, "name"),
    phone,
    email,
    request: str(f, "request"),
    force: str(f, "force") === "1",
    sendEmail: str(f, "sendEmail") === "1" && !!email,
  };
}
const mailNote = (asked: boolean, sent: boolean) =>
  sent ? " E-mail envoyé au client." : !asked ? "" : " E-mail non envoyé : aucune boîte d'envoi n'est reliée.";

/** Réservation prise au téléphone ou sur place : elle compte dans les places proposées en ligne. */
export async function addBookingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    let r, asked;
    try {
      const d = bookingFields(f);
      // Client déjà venu, noté après coup : lui confirmer une heure passée n'aurait pas de sens (après minuit : service du soir).
      const passee = d.day === todayParis() && d.time >= "05:00" && parisInstant(d.day, d.time) < new Date();
      d.sendEmail &&= !passee;
      asked = d.sendEmail;
      if (!d.force) await refuseClosedDay(s.ctx, str(f, "establishmentId"), todayParis(), d.day);
      r = await createReservation(s.ctx, {
        ...d,
        establishmentId: str(f, "establishmentId"),
        source: str(f, "source") as ReservationSource,
      });
    } catch (e) {
      return fail(e);
    }
    if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
    revalidatePath(PATH);
    return { status: "success", message: `Réservation ajoutée.${mailNote(asked, r.emailed)}` };
  });
}

/** Changer la date, l'heure, le nombre de personnes ou les coordonnées. */
export async function editBookingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.manage");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "reservation", entityId: str(f, "id"), action: "reservation.update" },
    f,
  );
  if (autre) return { status: "error", message: autre };
  let r, asked;
  try {
    const { reservation: cur, tables } = await getReservation(s.ctx, str(f, "id"));
    // Un collègue a pu déplacer la réservation depuis : ce que la personne n'a pas touché garde sa valeur enregistrée.
    const d = fusionner(bookingFields(f), cur, champsInchanges(f));
    const sameSlot = cur.day === d.day && cur.time === d.time;
    if (!d.force && cur.day !== d.day) await refuseClosedDay(s.ctx, cur.establishmentId, todayParis(), d.day);
    // Adresse corrigée : la confirmation part à la nouvelle (C16-350), sauf demande encore sans réponse.
    const readdressed = cur.status === "confirmee" && cur.email?.toLowerCase() !== d.email?.toLowerCase();
    asked = d.sendEmail && (!(sameSlot && cur.covers === Number(d.covers)) || readdressed);
    r = await updateReservation(s.ctx, cur.id, {
      ...d,
      // Même créneau et pas plus de monde (coordonnées, demande) : rien à revérifier, même un jour fermé depuis.
      force: d.force || (sameSlot && Number(d.covers) <= cur.covers),
      establishmentId: cur.establishmentId,
      source: cur.source as ReservationSource,
      status: cur.status === "en_attente" ? "en_attente" : "confirmee",
      internalNote: cur.internalNote,
      tableIds: sameSlot ? tables.map((t) => t.id) : [],
    });
  } catch (e) {
    return fail(e);
  }
  if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath(PATH);
  return { status: "success", message: `Réservation modifiée.${mailNote(asked, r.emailed)}` };
}
