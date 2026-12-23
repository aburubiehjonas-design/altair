"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requestMeta } from "@/lib/auth/session";
import { LoyaltyError } from "@/lib/services/marketing/loyalty";
import { EXISTING_CUSTOMER_MESSAGE, publicSignup } from "@/lib/services/marketing/loyalty-cards";
import { asForm } from "@/lib/web/action-args";

export type SignupState = { status: "idle" | "error" | "done"; message: string | null };

export async function signupAction(_p: SignupState, f: FormData): Promise<SignupState> {
  f = asForm(f);
  const s = (k: string) => String(f.get(k) ?? "");
  let card: string | null;
  try {
    ({ card } = await publicSignup(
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
    ));
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].join(" · ") };
    if (e instanceof LoyaltyError) return { status: "error", message: e.message };
    console.error("[carte de fidélité]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
  if (!card) return { status: "done", message: EXISTING_CUSTOMER_MESSAGE };
  redirect(`/carte/${card}?nouvelle=1`);
}
