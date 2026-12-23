"use client";
import { useTransition } from "react";
import { X } from "lucide-react";
import { deleteNotificationAction } from "@/app/(app)/notifications/actions";
import { showToast } from "@/components/ui/toast";
import { GESTE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";

/** Supprimer une seule ligne de la liste (et ses répétitions du jour). */
export function DeleteLine({ ids, title }: { ids: string[]; title: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Supprimer : ${title}`}
      title="Supprimer"
      data-notif-delete
      onClick={() =>
        start(async () => {
          const f = new FormData();
          f.set("ids", ids.join(","));
          const r = await envoiSansCoupure(deleteNotificationAction({ status: "idle", message: null }, f), {
            status: "error",
            message: GESTE_COUPURE,
          });
          showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");
        })
      }
      className="mr-1 mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-danger/8 hover:text-danger disabled:opacity-40 pointer-coarse:h-11 pointer-coarse:w-11"
    >
      <X className="h-4 w-4" aria-hidden />
    </button>
  );
}
