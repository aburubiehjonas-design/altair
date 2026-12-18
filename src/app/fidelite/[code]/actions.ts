"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requestMeta } from "@/lib/auth/session";
import { LoyaltyError } from "@/lib/services/marketing/loyalty";
import { publicSignup } from "@/lib/services/marketing/loyalty-cards";

export type SignupState = { message: string | null };

export async function signupAction(_p: SignupState, f: FormData): Promise<SignupState> {
  const s = (k: string) => String(f.get(k) ?? "");
  let card: string;
  try {
    card = await publicSignup(
      s("code"),
      {
        firstName: s("firstName"),
        lastName: s("lastName"),
        email: s("email"),
        phone: s("phone"),
        consentEmail: s("consentEmail") === "1",
        website: s("website"),
      },
      await requestMeta(),
    );
  } catch (e) {
    if (e instanceof ZodError) return { message: [...new Set(e.issues.map((i) => i.message))].join(" · ") };
    if (e instanceof LoyaltyError) return { message: e.message };
    console.error("[carte de fidélité]", e);
    return { message: "Erreur technique : réessayez dans un instant." };
  }
  redirect(`/carte/${card}?nouvelle=1`);
}
