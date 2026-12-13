import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/** Kit presse (module Marketing, v0.383) : réservé aux personnes qui voient le marketing. */
export default async function KitPresseLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return <>{children}</>;
}
