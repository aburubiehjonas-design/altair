import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

/** Ma carte (module Marketing) : réservé aux personnes qui voient le marketing. */
export default async function MaCarteLayout({ children }: { children: ReactNode }) {
  await requirePage("marketing.view");
  return <>{children}</>;
}
