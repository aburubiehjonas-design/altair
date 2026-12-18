import { redirect } from "next/navigation";

type SP = Record<string, string | string[] | undefined>;

/** Redirige une ancienne adresse vers sa nouvelle place en gardant les paramètres simples (messages, établissement). */
export function redirectKeepingQuery(target: string, sp: SP): never {
  const q = new URLSearchParams(
    Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])) as [string, string][],
  ).toString();
  redirect(`${target}${q ? `${target.includes("?") ? "&" : "?"}${q}` : ""}`);
}
