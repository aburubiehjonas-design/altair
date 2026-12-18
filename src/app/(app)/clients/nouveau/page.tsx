import { redirect } from "next/navigation";

/** « Nouveau client » retiré (v0.568, demande du porteur) : les fiches se créent seules à chaque réservation. */
export default function Page() {
  redirect("/clients");
}
