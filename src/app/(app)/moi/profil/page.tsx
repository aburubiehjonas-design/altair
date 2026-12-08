import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";

/** Ancien « Mon profil » de l'Espace salarié : depuis la v0.271, l'onglet « Moi » de l'application « Mon espace ». */
export default async function MyProfile() {
  await requirePage("self.view");
  redirect("/mon-planning/moi");
}
