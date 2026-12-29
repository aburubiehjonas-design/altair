import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { lienDeNotification } from "@/lib/auth/lien-ouvrable";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { NotificationList } from "@/components/notifications/list";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; filtre?: string; moins?: string }>;
}) {
  const s = await requirePage();
  const view = viewOf(s.org);
  return (
    <NotificationList
      ctx={s.ctx}
      base="/notifications"
      settings="/notifications/preferences"
      linkFor={(href) => (pathHidden(href.split(/[?#]/)[0]!, view) ? null : lienDeNotification(s.ctx, href))}
      search={await searchParams}
    />
  );
}
