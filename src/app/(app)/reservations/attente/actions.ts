"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type Permission } from "@/lib/auth/permissions";
import { ReservationError } from "@/lib/services/reservations/reservations";
import {
  addToWaitlist,
  convertWaitlist,
  offerPlace,
  removeFromWaitlist,
  setWaitlistAutoOffer,
} from "@/lib/services/reservations/waitlist";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(
  perm: Permission,
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
  mail = false,
): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (e instanceof ReservationError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[liste d'attente]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  if (mail) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/reservations", "layout");
  return { status: "success", message };
}

export async function addWaitlistAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("reservations.manage", async (ctx) => {
    await addToWaitlist(
      ctx,
      {
        establishmentId: str(f, "establishmentId"),
        day: str(f, "day"),
        timeFrom: str(f, "timeFrom"),
        timeTo: str(f, "timeTo"),
        covers: str(f, "covers") as never,
        name: str(f, "name"),
        phone: str(f, "phone"),
        email: str(f, "email"),
        note: str(f, "note"),
      },
      todayParis(),
    );
    return "Inscrit sur la liste d'attente : une place libérée lui sera proposée automatiquement.";
  });
}

export async function offerWaitlistAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(
    "reservations.manage",
    async (ctx) => {
      await offerPlace(ctx, str(f, "id"), str(f, "time"));
      return "Place proposée par e-mail.";
    },
    true,
  );
}

export async function convertWaitlistAction(_p: FormState, f: FormData): Promise<FormState> {
  return run(
    "reservations.manage",
    async (ctx) => {
      const r = await convertWaitlist(ctx, str(f, "id"), {
        time: str(f, "time"),
        force: str(f, "force") === "1",
        sendEmail: str(f, "sendEmail") === "1",
      });
      return `Réservation créée à ${r.reservation.time.replace(":", " h ")}${r.tables.length ? ` · table ${r.tables.join(" + ")}` : ""}${r.emailed ? " · confirmation envoyée" : ""}.`;
    },
    true,
  );
}

export async function removeWaitlistAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("reservations.manage", async (ctx) => {
    await removeFromWaitlist(ctx, str(f, "id"), str(f, "reason"));
    return "Retiré de la liste d'attente.";
  });
}

export async function waitlistSettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("reservations.settings", async (ctx) => {
    const on = str(f, "auto") === "1";
    await setWaitlistAutoOffer(ctx, str(f, "establishmentId"), on);
    return on
      ? "Les places libérées seront proposées automatiquement."
      : "Proposition automatique coupée : la liste reste consultable.";
  });
}
