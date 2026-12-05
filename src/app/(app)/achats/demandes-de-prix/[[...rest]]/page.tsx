import { redirect } from "next/navigation";

/** Demandes de prix retirées à la demande du porteur (05/12/2026, v0.195) : les anciens liens mènent aux commandes. */
export default function PriceRequestsRemoved() {
  redirect("/achats/commandes");
}
