"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/account/structure";
import { backWithView, ficheDuRestaurant, switchBack } from "@/lib/web/switch-back";
import { ESTABLISHMENT_COOKIE } from "@/lib/web/establishment-choice";
import { switchOrganizationAction } from "./actions";
import { asForm } from "@/lib/web/action-args";

/**
 * Bouton « Restaurant » des applications (v0.333, demande du porteur du 11/12/2026 : « lier les mêmes restaurants d'un seul
 * groupe pour leurs gérants »). « o:<id> » : autre société du compte (même chemin que le sélecteur sous le logo, droits
 * relus) ; « e:<id> » ou « e:all » : établissement de la société en cours, retenu dans un témoin et relu par `loadScope`
 * quand l'adresse n'en précise pas. Seuls les établissements accessibles au compte sont acceptés.
 */
export async function switchRestaurantAction(form: FormData) {
  form = asForm(form);
  const choice = String(form.get("restaurant") ?? "");
  const back = switchBack(form.get("back"));
  if (choice.startsWith("o:")) {
    const f = new FormData();
    f.set("organizationId", choice.slice(2));
    f.set("back", back);
    return switchOrganizationAction(f);
  }
  const s = await requirePage();
  const id = choice.startsWith("e:") ? choice.slice(2) : "";
  const ests = await listEstablishments(s.ctx);
  if (id !== "all" && !ests.some((r) => r.e.id === id)) redirect(back);
  (await cookies()).set(ESTABLISHMENT_COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  // L'adresse n'impose plus l'ancien établissement ; la période, l'onglet et le filtre affichés sont gardés.
  const vue = form.get("vue");
  redirect(ficheDuRestaurant(form.get("back"), vue, id) ?? backWithView(back, vue));
}
