import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { viewOf } from "@/lib/modules/packs";
import { PageHeader } from "@/components/ui/primitives";
import { AccountSubNav } from "@/components/shell/account-sub-nav";
import { NotificationSettings } from "@/components/notifications/settings";

export const metadata: Metadata = { title: "Mes notifications" };

export default async function PreferencesPage() {
  const s = await requirePage();
  return (
    <>
      <AccountSubNav />
      <PageHeader
        eyebrow="Réglages · Mon compte"
        title="Mes notifications"
        description={`Où ALTAIR vous prévient, sujet par sujet. Ces choix sont les vôtres et valent ${
          s.orgs.length > 1
            ? `pour ${s.org.name} : vos autres comptes ont leurs propres choix.`
            : "pour tous vos restaurants."
        }`}
      />
      <NotificationSettings ctx={s.ctx} view={viewOf(s.org)} />
    </>
  );
}
