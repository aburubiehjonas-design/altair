import { currentSession } from "./session";

/** Personne déjà connectée sur cet appareil ; null pour une tablette partagée, qui n'est à personne. */
export async function personneConnectee(): Promise<{ name: string; email: string } | null> {
  const s = await currentSession();
  return s && !s.tablet ? { name: s.user.displayName, email: s.user.email } : null;
}
