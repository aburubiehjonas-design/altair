import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { viewOf } from "@/lib/modules/packs";
import { PLANNING_ONLY_TOPICS } from "@/lib/team/planning-only";
import { PageHeader } from "@/components/ui/primitives";
import { NotificationSettings } from "@/components/notifications/settings";

export const metadata: Metadata = { title: "Mes notifications" };

export default async function MyNotificationSettingsPage() {
  const s = await requirePage();
  return (
    <>
      <Link
        href="/mon-planning/notifications"
        className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Notifications
      </Link>
      <PageHeader title="Mes notifications" description="Où ALTAIR vous prévient, sujet par sujet." />
      <NotificationSettings
        ctx={s.ctx}
        view={viewOf(s.org)}
        only={isPlanningOnly(s.ctx) ? PLANNING_ONLY_TOPICS : undefined}
      />
    </>
  );
}
