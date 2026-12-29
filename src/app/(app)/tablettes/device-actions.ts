"use server";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  TABLET_MANAGE_PERMISSION,
  TABLET_MODES,
  TabletError,
  createTablet,
  renewPairingCode,
  revokeTablet,
  type TabletMode,
} from "@/lib/services/account/tablets";
import { reglerAppareilsArretes, resumeTablet } from "@/lib/services/account/tablets-arret";
import type { FormState } from "@/components/ui/action-form";
import { pairingState, type PairingState } from "./pairing";
import { asForm } from "@/lib/web/action-args";

/**
 * « Tablettes et téléphones » de chaque module (v0.202) : une seule page par module (HACCP, Pointeuse, Achats), chacune
 * n'ajoute que des appareils de ce module. Le service vérifie le droit de gestion du module et l'établissement.
 */
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const DEVICE_PAGES: Record<TabletMode, string> = {
  haccp: "/haccp/appareils",
  pointeuse: "/pointeuse/appareils",
  achats: "/achats/appareils",
};

function modeOf(f: FormData): TabletMode {
  const m = str(f, "mode");
  if (!(TABLET_MODES as readonly string[]).includes(m)) throw new TabletError("Type d'appareil invalide.");
  return m as TabletMode;
}

function errorMessage(e: unknown, tag: string) {
  unstable_rethrow(e); // droit manquant ou session finie : la redirection de requirePage n'est pas une panne
  if (e instanceof ZodError) return [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ");
  if (e instanceof TabletError || e instanceof PermissionDeniedError) return e.message;
  console.error(`[appareils:${tag}]`, e);
  return "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";
}

/** Gestionnaire connecté avec son compte : un appareil appairé ne crée ni ne retire d'appareil. */
async function requireManager(mode: TabletMode) {
  const s = await requirePage(TABLET_MANAGE_PERMISSION[mode]);
  if (s.tablet)
    throw new TabletError(
      "Les tablettes et téléphones se gèrent depuis un compte, pas depuis un appareil relié par un code.",
    );
  return s;
}

export async function addDeviceAction(_p: PairingState, f: FormData): Promise<PairingState> {
  f = asForm(f);
  try {
    const mode = modeOf(f);
    const s = await requireManager(mode);
    const r = await createTablet(s.ctx, { establishmentId: str(f, "establishmentId"), mode, name: str(f, "name") });
    revalidatePath(DEVICE_PAGES[mode]);
    return await pairingState(r.code);
  } catch (e) {
    return { status: "error", message: errorMessage(e, "ajout") };
  }
}

export async function renewDeviceAction(_p: PairingState, f: FormData): Promise<PairingState> {
  f = asForm(f);
  try {
    const mode = modeOf(f);
    const s = await requireManager(mode);
    const r = await renewPairingCode(s.ctx, str(f, "id"));
    await reglerAppareilsArretes(s.ctx, str(f, "id"));
    revalidatePath(DEVICE_PAGES[mode]);
    return await pairingState(r.code);
  } catch (e) {
    return { status: "error", message: errorMessage(e, "renouvellement") };
  }
}

export async function revokeDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  try {
    const mode = modeOf(f);
    const s = await requireManager(mode);
    await revokeTablet(s.ctx, str(f, "id"));
    await reglerAppareilsArretes(s.ctx, str(f, "id"));
    revalidatePath(DEVICE_PAGES[mode]);
  } catch (e) {
    return { status: "error", message: errorMessage(e, "retrait") };
  }
  return { status: "success", message: "Appareil retiré : il n'a plus accès à rien." };
}

/** Appareil arrêté avec le départ de la personne qui l'avait ajouté : repris au nom de celle qui touche le bouton (C07-242). */
export async function resumeDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  try {
    const mode = modeOf(f);
    const s = await requireManager(mode);
    await resumeTablet(s.ctx, str(f, "id"));
    await reglerAppareilsArretes(s.ctx, str(f, "id"));
    revalidatePath(DEVICE_PAGES[mode]);
  } catch (e) {
    return { status: "error", message: errorMessage(e, "reprise") };
  }
  return { status: "success", message: "Appareil remis en service. Rouvrez l'application sur l'appareil." };
}
