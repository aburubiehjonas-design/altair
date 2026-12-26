import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";

/** Adresse inconnue de Mon espace (vieux lien) : sans cette page, Next.js sert celle du site, sans les onglets du salarié. */
export default async function UnknownInMySpace() {
  await requirePage("self.view");
  notFound();
}
