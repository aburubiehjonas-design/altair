"use client";
import { type OrderState } from "./actions";
import { Alert } from "@/components/ui/primitives";
import { frNum, isNum, normNum } from "@/lib/ui/quantity-input";

export const idle: OrderState = { status: "idle", message: null };
/** `className` : marge quand le message est posé dans la barre collée en bas (invisible sinon, sous toute la liste). */
export const Result = ({ s, className }: { s: OrderState; className?: string }) => (
  <div aria-live="polite">
    {s.message && (
      <div className={className}>
        <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
      </div>
    )}
  </div>
);
export const norm = normNum;
export const okNum = isNum;
export const fmtQ = frNum;
