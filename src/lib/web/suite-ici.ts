import { requestPathAndSearch } from "@/lib/auth/session";
import { resteIci } from "./establishment-choice";

/** Adresse d'une redirection, gardée sur le restaurant de la page demandée (« ?e= », C11-099). */
export async function suiteIci(href: string): Promise<string> {
  const search = (await requestPathAndSearch()).split("?")[1] ?? "";
  const q = new URLSearchParams(search);
  return q.get("e") ? resteIci(href, q.get("e")) : resteIci(href, q.get("ici"), "ici");
}
