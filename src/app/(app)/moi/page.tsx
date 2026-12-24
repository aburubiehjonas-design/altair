import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage } from "@/lib/auth/session";
import { TeamPlanningScreen } from "@/components/team/my-space/team-planning-screen";
import { isCalendarDay } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "Mon planning" };

/**
 * Ancien espace salarié dans ALTAIR. Audit RH RHP-07 (v0.598) : une seule application salarié, « Mon espace » ; le
 * navigateur y est renvoyé. L'application PLANNING des stores, qui n'ouvre pas Mon espace, garde cette page.
 */
export default async function MyPlanning({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePage("self.view");
  const sp = await searchParams;
  if (!storeAppFromUserAgent((await headers()).get("user-agent"))) {
    const q = new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"));
    const date = sp.date && isCalendarDay(sp.date) ? `?date=${sp.date}` : "";
    redirect(sp.vue === "jour" || sp.vue === "semaine" ? `/mon-planning/equipe?${q}` : `/mon-planning${date}`);
  }
  return <TeamPlanningScreen sp={sp} base="/moi" signHref="/mon-planning/documents" />;
}
