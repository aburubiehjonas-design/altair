"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { BookingChannelError, saveBookingChannels } from "@/lib/services/reservations/booking-channels";
import {
  PartnerBookingError,
  connectPartner,
  disconnectPartner,
  importPartnerFile,
  syncPartner,
} from "@/lib/services/reservations/partner-bookings";
import { isBookingPartner, partnerLabel } from "@/lib/reservations/partners";
import { MAX_PARTNER_CSV_BYTES } from "@/lib/imports/partner-bookings-csv";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  ReservationError,
  addException,
  assignTables,
  availability,
  seatWalkIn,
  createDefaultServices,
  createReservation,
  findCustomers,
  freeTables,
  removeException,
  saveReminderSettings,
  saveSelfCancelSettings,
  saveService,
  sendConfirmation,
  setReservationStatus,
  updateReservation,
  type ReservationInput,
} from "@/lib/services/reservations/reservations";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import {
  parisInstant,
  suggestTables,
  timeInService,
  toMinutes,
  type ReservationStatus,
} from "@/lib/reservations/rules";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ReservationError || e instanceof BookingChannelError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[reservations]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Créneaux d'un jour pour un nombre de couverts (formulaire de réservation). */
export async function availabilityAction(
  establishmentId: string,
  day: string,
  covers: number,
  excludeId?: string | null,
) {
  const s = await requirePage("reservations.manage");
  try {
    const a = await availability(s.ctx, establishmentId, day, Math.max(1, Math.min(500, Math.round(covers) || 1)), {
      excludeReservationId: excludeId ?? undefined,
    });
    return {
      ok: true as const,
      services: a.map((x) => ({
        id: x.service.id,
        name: x.service.name,
        closed: x.closed,
        closedNote: x.closedNote,
        serviceLeft: x.serviceLeft,
        durationMinutes: x.service.durationMinutes,
        slots: x.slots,
      })),
    };
  } catch (e) {
    return { ok: false as const, message: fail(e).message };
  }
}

/** Tables du plan avec leur disponibilité sur le créneau choisi. */
export async function tablesAction(
  establishmentId: string,
  day: string,
  time: string,
  durationMinutes: number,
  covers: number,
  excludeId?: string | null,
  firstTime?: string | null,
  lastTime?: string | null,
) {
  const s = await requirePage("reservations.manage");
  try {
    const nextDay =
      !!firstTime &&
      !!lastTime &&
      toMinutes(lastTime) < toMinutes(firstTime) &&
      toMinutes(time) < toMinutes(firstTime) &&
      timeInService(time, { firstTime, lastTime });
    const start = parisInstant(day, time, nextDay);
    const end = new Date(start.getTime() + Math.max(15, Math.min(720, durationMinutes)) * 60_000);
    const all = await freeTables(s.ctx, establishmentId, start, end, excludeId);
    const best =
      suggestTables(
        all.filter((t) => t.free),
        covers,
      )[0]?.id ?? null;
    return {
      ok: true as const,
      tables: all.map((t) => ({ id: t.id, label: t.label ?? "", seats: t.seats ?? 0, room: t.room, free: t.free })),
      suggested: best,
    };
  } catch (e) {
    return { ok: false as const, message: fail(e).message };
  }
}

export async function customersAction(q: string) {
  const s = await requirePage("reservations.manage");
  try {
    return await findCustomers(s.ctx, q);
  } catch {
    return [];
  }
}

export async function saveReservationAction(
  id: string | null,
  input: ReservationInput,
): Promise<FormState & { id?: string }> {
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = id ? await updateReservation(s.ctx, id, input) : await createReservation(s.ctx, input);
  } catch (e) {
    return fail(e);
  }
  if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: `${id ? "Réservation modifiée" : "Réservation enregistrée"}${r.tables.length ? ` · table ${r.tables.join(" + ")}` : ""}${r.emailed ? " · e-mail envoyé au client" : ""}.`,
    id: r.reservation.id,
  };
}

export async function statusAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = await setReservationStatus(s.ctx, str(f, "id"), str(f, "status") as ReservationStatus, {
      reason: str(f, "reason"),
      notify: str(f, "notify") === "1",
    });
  } catch (e) {
    return fail(e);
  }
  if (r.emailed || r.waitlistOffered) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: `${r.emailed ? "Fait · e-mail envoyé au client." : "Fait."}${r.waitlistOffered ? ` Place proposée par e-mail à ${r.waitlistOffered} (liste d'attente).` : ""}`,
  };
}

export async function resendAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.manage");
  try {
    await sendConfirmation(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "E-mail de confirmation envoyé." };
}

export async function saveServiceAction(_p: FormState, f: FormData): Promise<FormState> {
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
  revalidatePath("/reservations", "layout");
  return { status: "success", message: id ? "Service enregistré." : "Service ajouté." };
}

export async function defaultServicesAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await createDefaultServices(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "Services Midi et Soir créés : ajustez-les ci-dessous." };
}

export async function addExceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await addException(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      day: str(f, "day"),
      serviceId: str(f, "serviceId"),
      closed: str(f, "kind") !== "capacite",
      serviceCapacity: str(f, "serviceCapacity"),
      note: str(f, "note"),
    } as never);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "Exception ajoutée." };
}

export async function removeExceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await removeException(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "Exception retirée." };
}

/* ───────── Service en direct ───────── */
type LiveResult = { ok: boolean; message: string };

export async function walkInAction(input: {
  establishmentId: string;
  tableIds: string[];
  covers: number;
  name?: string;
  phone?: string;
  durationMinutes: number;
}): Promise<LiveResult> {
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = await seatWalkIn(s.ctx, input);
  } catch (e) {
    return { ok: false, message: fail(e).message ?? "Erreur." };
  }
  revalidatePath("/reservations", "layout");
  const until = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(r.reservation.endsAt)
    .replace(":", " h ");
  return {
    ok: true,
    message: `${pluriel(r.reservation.covers, "couvert installé")} table ${r.tables.join(" + ")}${r.shortened ? ` · table à libérer à ${until}` : ""}.`,
  };
}

export async function assignAction(id: string, tableIds: string[]): Promise<LiveResult> {
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = await assignTables(s.ctx, id, tableIds);
  } catch (e) {
    return { ok: false, message: fail(e).message ?? "Erreur." };
  }
  revalidatePath("/reservations", "layout");
  return { ok: true, message: `${r.reservation.name} : table ${r.tables.join(" + ")}.` };
}

export async function liveStatusAction(id: string, status: ReservationStatus): Promise<LiveResult> {
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = await setReservationStatus(s.ctx, id, status);
  } catch (e) {
    return { ok: false, message: fail(e).message ?? "Erreur." };
  }
  if (r.waitlistOffered) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/reservations", "layout");
  const verb: Record<string, string> = {
    arrivee: "installé(e)",
    terminee: "parti(e) : table libérée",
    no_show: "non venu(e) : table libérée",
  };
  return { ok: true, message: `${r.reservation.name} ${verb[status] ?? "mis à jour"}.` };
}

export async function reminderSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await saveReminderSettings(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      reminderEmail: str(f, "reminderEmail") === "1",
      reminderHour: str(f, "reminderHour"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: str(f, "reminderEmail") === "1" ? "Rappel de la veille activé." : "Rappel de la veille désactivé.",
  };
}

export async function onlineSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  const enabled = str(f, "enabled") === "1";
  try {
    await saveOnlineSettings(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        enabled,
        maxCovers: str(f, "maxCovers"),
        autoConfirm: str(f, "autoConfirm") === "1",
        leadMinutes: String(Number(str(f, "leadHours") || "0") * 60),
        days: str(f, "days"),
        message: str(f, "message"),
        groups: str(f, "groups") === "1",
      },
      { newLink: str(f, "newLink") === "1" },
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return { status: "success", message: enabled ? "Réservation en ligne ouverte." : "Réservation en ligne fermée." };
}

/** Bouton « Réserver » : canal par emplacement (Instagram, Google, site) et liens des pages TheFork, OpenTable, Zenchef. */
export async function bookingChannelsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await saveBookingChannels(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      instagram: str(f, "instagram"),
      google: str(f, "google"),
      site: str(f, "site"),
      theforkUrl: str(f, "theforkUrl"),
      opentableUrl: str(f, "opentableUrl"),
      zenchefUrl: str(f, "zenchefUrl"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message:
      "Boutons « Réserver » enregistrés. Les liens déjà collés sur Instagram et Google suivent ce choix tout de suite.",
  };
}

/** Plateformes (TheFork, OpenTable, Google) : relier, lire maintenant, arrêter. */
export async function partnerConnectionAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  const est = str(f, "establishmentId"),
    partner = str(f, "partner"),
    op = str(f, "op");
  try {
    if (op === "disconnect") {
      await disconnectPartner(s.ctx, est, partner);
      revalidatePath("/reservations", "layout");
      return { status: "success", message: "Lecture arrêtée. Les réservations déjà reçues restent dans l'agenda." };
    }
    const r =
      op === "sync" && isBookingPartner(partner)
        ? await syncPartner(s.ctx, est, partner)
        : await connectPartner(s.ctx, est, partner);
    revalidatePath("/reservations", "layout");
    return {
      status: "success",
      message: `${partnerLabel(partner)} lu : ${pluriel(r.created, "nouvelle")}, ${pluriel(r.updated, "modifiée")}, ${pluriel(r.cancelled, "annulée")}, ${pluriel(r.unchanged, "inchangée")}${r.skipped ? `, ${pluriel(r.skipped, "non reprise", "non reprises")}` : ""}.`,
    };
  } catch (e) {
    if (e instanceof PartnerBookingError) return { status: "error", message: e.message };
    return fail(e);
  }
}

export type PartnerFileState = {
  status: "idle" | "success" | "error";
  message: string | null;
  issues: { line: number; column?: string; message: string }[];
};

/** Secours : fichier CSV pivot des réservations des plateformes. */
export async function partnerFileAction(_p: PartnerFileState, f: FormData): Promise<PartnerFileState> {
  const s = await requirePage("reservations.manage");
  const file = f.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Sélectionnez un fichier CSV.", issues: [] };
  if (file.size > MAX_PARTNER_CSV_BYTES)
    return { status: "error", message: "Fichier trop volumineux (2 Mo maximum).", issues: [] };
  if (!/\.(csv|txt)$/i.test(file.name))
    return {
      status: "error",
      message: "Format attendu : .csv (depuis Excel : « Enregistrer sous… CSV UTF-8 »).",
      issues: [],
    };
  try {
    const r = await importPartnerFile(s.ctx, str(f, "establishmentId"), await file.text());
    if (!r.ok)
      return {
        status: "error",
        message: `Fichier refusé : ${pluriel(r.errors.length, "erreur")}. Rien n'a été importé.`,
        issues: r.errors.slice(0, 30),
      };
    revalidatePath("/reservations", "layout");
    const t = r.summaries.reduce(
      (a, x) => ({
        c: a.c + x.created,
        u: a.u + x.updated,
        x: a.x + x.cancelled,
        n: a.n + x.unchanged,
        k: a.k + x.skipped,
      }),
      { c: 0, u: 0, x: 0, n: 0, k: 0 },
    );
    return {
      status: "success",
      message: `Fichier lu : ${pluriel(t.c, "nouvelle")}, ${pluriel(t.u, "modifiée")}, ${pluriel(t.x, "annulée")}, ${pluriel(t.n, "inchangée")}${t.k ? `, ${pluriel(t.k, "non reprise", "non reprises")}` : ""}.`,
      issues: r.summaries
        .flatMap((x) => x.notes.map((n) => ({ line: 0, column: n.ref, message: n.reason })))
        .slice(0, 30),
    };
  } catch (e) {
    const st = fail(e);
    return { status: "error", message: st.message, issues: [] };
  }
}

export async function selfCancelSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("reservations.settings");
  try {
    await saveSelfCancelSettings(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      selfCancelEnabled: str(f, "selfCancelEnabled") === "1",
      selfCancelMinutes: str(f, "selfCancelMinutes"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: str(f, "selfCancelEnabled") === "1" ? "Annulation en ligne activée." : "Annulation en ligne désactivée.",
  };
}
