"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  FloorError,
  createRoom,
  duplicateRoom,
  saveLayout,
  setRoomArchived,
  deleteRoom,
  type LayoutInput,
} from "@/lib/services/reservations/floor-plan";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const meters = (s: string) => {
  const n = Number(s.replace(",", ".").trim());
  return Number.isFinite(n) && s.trim() ? Math.round(n * 100) : NaN;
};

function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof FloorError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[salle]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createRoomAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("floor.manage");
  let id: string;
  try {
    id = (
      await createRoom(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
        widthCm: meters(str(f, "width")),
        heightCm: meters(str(f, "height")),
      })
    ).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/salle", "layout");
  redirect(`/salle/${id}`);
}

export async function saveLayoutAction(roomId: string, layout: LayoutInput): Promise<FormState & { version?: number }> {
  const s = await requirePage("floor.manage");
  try {
    const r = await saveLayout(s.ctx, roomId, layout);
    revalidatePath("/salle", "layout");
    return {
      status: "success",
      message: `Plan enregistré : ${pluriel(r.tables, "table")}, ${pluriel(r.seats, "couvert")}.`,
      version: r.room.version,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function duplicateRoomAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("floor.manage");
  let id: string;
  try {
    id = (await duplicateRoom(s.ctx, str(f, "id"))).room.id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/salle", "layout");
  redirect(`/salle/${id}`);
}

export async function archiveRoomAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("floor.manage");
  const archived = str(f, "archived") === "1";
  try {
    await setRoomArchived(s.ctx, str(f, "id"), archived);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/salle", "layout");
  return {
    status: "success",
    message: archived ? "Salle archivée (ses tables sont retirées du plan)." : "Salle réactivée.",
  };
}

export async function deleteRoomAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("floor.manage");
  try {
    await deleteRoom(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/salle", "layout");
  redirect("/salle?supprime=1");
}
