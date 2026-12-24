"use client";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { deleteNotificationAction } from "@/app/(app)/notifications/actions";
import { tellRemoved } from "@/components/notifications/live-count";
import { showToast } from "@/components/ui/toast";
import { GESTE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";

/** Une ligne de la liste, avec sa suppression (et celle de ses répétitions du jour) sans redessiner la page. */
export function NotificationLine({ ids, title, children }: { ids: string[]; title: string; children: ReactNode }) {
  const router = useRouter();
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();
  const row = useRef<HTMLLIElement>(null);
  if (gone) return null;
  const remove = () =>
    start(async () => {
      const buttons = () => [...document.querySelectorAll<HTMLElement>("[data-notif-delete]")];
      const at = buttons().findIndex((b) => row.current?.contains(b));
      const r = await envoiSansCoupure(deleteNotificationAction(ids), { status: "error", message: GESTE_COUPURE });
      showToast(r.message ?? "", r.status === "error" ? "erreur" : "ok");
      if (r.status === "error") return;
      // Dernière ligne de la page : la page suivante, ou « Aucune notification ».
      if (document.querySelectorAll("[data-notif]").length <= 1) router.refresh();
      else {
        // Au clavier : le bouton de la ligne suivante, sinon de la précédente ; sans cela il fallait repartir du haut de la page.
        const all = buttons();
        (all[at + 1] ?? all[at - 1])?.focus({ preventScroll: true });
        setGone(true);
        tellRemoved(ids.length);
      }
    });
  return (
    <li ref={row} className="flex items-start" data-notif>
      {children}
      <button
        type="button"
        disabled={pending}
        aria-label={`Supprimer : ${title}`}
        title="Supprimer"
        data-notif-delete
        onClick={remove}
        className="mr-1 mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-danger/8 hover:text-danger disabled:opacity-40 pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </li>
  );
}
