import { redirect } from "next/navigation";

/** Retiré en v0.569 (demande du porteur du 18/12/2026) : les notifications se règlent dans Mon compte. */
export default function Page() {
  redirect("/notifications/preferences");
}
