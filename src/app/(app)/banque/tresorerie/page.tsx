import { redirect } from "next/navigation";

// Audit Finance F-01 (v0.459) : une seule Trésorerie, à l'adresse /banque.
export default async function OldCashForecastPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, val] of Object.entries(sp)) if (typeof val === "string") q.set(k, val);
  redirect(`/banque${q.size ? `?${q}` : ""}`);
}
