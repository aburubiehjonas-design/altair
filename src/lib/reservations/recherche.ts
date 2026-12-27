import { chiffresTelephone, trouveMots } from "@/lib/format/sans-accent";

/** Ce qu'on tape avant de chercher un client : moins de 4 chiffres d'un téléphone ramènerait tout le monde. */
const PHONE_MIN = 4;

export const bookingQuery = (q: string | string[] | undefined) => (typeof q === "string" ? q.trim().slice(0, 80) : "");

/** Réservation au nom, au téléphone ou à l'adresse tapés (« dupont », « 06 12 34 », « marie@… »). */
export function matchesBooking(r: { name: string; phone: string | null; email?: string | null }, q: string): boolean {
  if (!q) return true;
  const digits = chiffresTelephone(q);
  if (digits.length >= PHONE_MIN && r.phone?.replace(/\D/g, "").includes(digits)) return true;
  return trouveMots(`${r.name} ${r.email ?? ""}`, q);
}
