import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess, type PlatformPole } from "@/lib/services/platform/platform";

/** Page de supervision d'un module (v0.330) : super-administrateur ou membre du pôle, sinon 404 (comme les autres onglets). */
export async function requirePole(pole: PlatformPole) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes(pole))) notFound();
  return { s, access };
}
