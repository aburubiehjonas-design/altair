import type { ReactNode } from "react";
import { requirePage } from "@/lib/auth/session";

export default async function RapportsLayout({ children }: { children: ReactNode }) {
  await requirePage("dashboard.view");
  return <>{children}</>;
}
