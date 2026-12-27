"use server";
import { ZodError } from "zod";
import { requestMeta } from "@/lib/auth/session";
import {
  PublicBookingError,
  publicBook,
  publicGroupRequest,
  publicNextDayFor,
  publicTimes,
} from "@/lib/services/reservations/online-booking";
import { LeadError } from "@/lib/services/marketing/commercial";
import { ReservationError } from "@/lib/services/reservations/reservations-commun";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm, asNumber, asText } from "@/lib/web/action-args";

export async function timesAction(token: string, day: string, covers: number) {
  covers = asNumber(covers);
  day = asText(day);
  token = asText(token);
  try {
    return await publicTimes(String(token), String(day), Number(covers));
  } catch (e) {
    // Panne chez nous : `null`, pour ne pas annoncer « complet » à un client alors qu'il reste des tables (C04-110).
    console.error("[réservation en ligne]", e);
    return null;
  }
}

/** Prochaine date où il reste une table, quand le jour choisi est complet ou fermé. */
export async function nextDayAction(
  token: string,
  day: string,
  covers: number,
): Promise<{ day: string | null; refus?: string }> {
  covers = asNumber(covers);
  day = asText(day);
  token = asText(token);
  try {
    return { day: await publicNextDayFor(token, day, covers, await requestMeta()) };
  } catch (e) {
    if (e instanceof PublicBookingError) return { day: null, refus: e.message };
    console.error("[réservation en ligne]", e);
    return { day: null, refus: "Recherche impossible pour le moment : réessayez, ou appelez le restaurant." };
  }
}

export type BookState = {
  status: "idle" | "done" | "error";
  message: string | null;
  confirmed?: boolean;
  /** Un e-mail part vraiment (adresse donnée et boîte d'envoi reliée). */
  emailed?: boolean;
  /** Page personnelle du client (voir, annuler) : donnée aussi à celui qui n'a pas laissé d'e-mail. */
  manage?: string;
};

export async function bookAction(_p: BookState, f: FormData): Promise<BookState> {
  f = asForm(f);
  const s = (k: string) => String(f.get(k) ?? "");
  try {
    const r = await publicBook(
      s("token"),
      {
        day: s("day"),
        time: s("time"),
        covers: s("covers"),
        name: s("name"),
        firstName: s("firstName"),
        phone: s("phone"),
        email: s("email"),
        request: s("request"),
        website: s("website"),
        consentEmail: s("consentEmail") === "1",
        consentWhatsapp: s("consentWhatsapp") === "1",
        consentEmailTracking: s("consentEmailTracking") === "1",
      },
      await requestMeta(),
      undefined,
      undefined,
      s("via") || null,
    );
    deliverAfterResponse(r.organizationId);
    return {
      status: "done",
      message: null,
      confirmed: r.status === "confirmee",
      emailed: r.emailed,
      manage: `/ma-reservation/${r.manageToken}`,
    };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    if (e instanceof PublicBookingError || e instanceof ReservationError)
      return { status: "error", message: e.message };
    console.error("[réservation en ligne]", e);
    return { status: "error", message: "Erreur technique : réessayez ou appelez le restaurant." };
  }
}

export type GroupState = { status: "idle" | "done" | "error"; message: string | null; emailed?: boolean };

export async function groupAction(_p: GroupState, f: FormData): Promise<GroupState> {
  f = asForm(f);
  const s = (k: string) => String(f.get(k) ?? "");
  try {
    const r = await publicGroupRequest(
      s("token"),
      {
        eventKind: s("eventKind") as "groupe",
        eventDate: s("eventDate"),
        guests: s("guests"),
        contactName: s("contactName"),
        company: s("company"),
        phone: s("phone"),
        email: s("email"),
        message: s("message"),
        menuId: s("menuId"),
        website: s("website"),
      },
      await requestMeta(),
    );
    deliverAfterResponse(r.organizationId);
    return { status: "done", message: null, emailed: r.emailed };
  } catch (e) {
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    if (e instanceof PublicBookingError || e instanceof LeadError) return { status: "error", message: e.message };
    console.error("[demande de groupe en ligne]", e);
    return { status: "error", message: "Erreur technique : réessayez ou appelez le restaurant." };
  }
}
