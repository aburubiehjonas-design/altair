"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Lightbulb } from "lucide-react";

/** En-tête : « Une idée ? Un souci ? » emporte la page en cours comme contexte ; la cloche mène aux notifications. */
export function FeedbackHeaderButtons({ unread }: { unread: number }) {
  const path = usePathname();
  const from = path.startsWith("/idees") || path.startsWith("/notifications") ? "" : `?depuis=${encodeURIComponent(path)}`;
  return (
    <>
      <Link href={`/idees/nouvelle${from}`} className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-[13px] text-muted hover:bg-surface-2 hover:text-fg" title="Proposer une idée, signaler un problème, poser une question">
        <Lightbulb className="h-4 w-4" aria-hidden /><span className="hidden md:inline">Une idée ? Un souci ?</span><span className="sr-only md:hidden">Une idée ? Un souci ?</span>
      </Link>
      <Link href="/notifications" className="relative grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label={unread ? `Notifications : ${unread} non lue(s)` : "Notifications"}>
        <Bell className="h-4 w-4" aria-hidden />
        {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
      </Link>
    </>
  );
}
