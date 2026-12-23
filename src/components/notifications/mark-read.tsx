"use client";
import { useEffect } from "react";
import { readNotificationsAction } from "@/app/(app)/notifications/actions";
import { tellUnread } from "./unread-event";

/** Posé par la liste : une fois affichées, ses lignes sont marquées comme lues et la cloche dit ce qui reste. */
export function MarkRead({ ids, left }: { ids: string[]; left: number }) {
  const key = ids.join(",");
  useEffect(() => {
    const tell = () => tellUnread(left);
    if (!key) return tell();
    // Coupure de réseau : elles restent non lues, la cloche garde son nombre.
    void readNotificationsAction(key.split(",")).then(tell, () => undefined);
  }, [key, left]);
  return null;
}
