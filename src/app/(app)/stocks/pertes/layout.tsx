import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";

/** Réservé à l'administration ALTAIR (v0.235) : les restaurants n'ont que la base (commander, recevoir, avoirs, inventaires, fiches). */
export default async function CentralOnlyLayout({ children }: { children: React.ReactNode }) {
  await requireCentralPurchasingPage();
  return children;
}
