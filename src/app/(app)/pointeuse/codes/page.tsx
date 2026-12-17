import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";

/** Ancienne page « Codes PIN » (retirée en v0.431, audit R-03) : ses réglages photo et QR sont dans « Réglages de la borne ». */
export default async function ClockPinsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage("clock.manage");
  const e = (await searchParams).e;
  redirect(typeof e === "string" && /^[0-9a-f-]{36}$/.test(e) ? `/pointeuse/reglages?e=${e}` : "/pointeuse/reglages");
}
