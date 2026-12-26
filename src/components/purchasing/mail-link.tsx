"use client";
import { Mail } from "lucide-react";
import { copyText } from "@/components/ui/copy-text";
import { buttonClass } from "@/components/ui/primitives";
import { showToast } from "@/components/ui/toast";
import { type PrefilledMail, mailHref, tooLongForMailLink } from "@/lib/purchasing/mail-link";

/** Ouvre l'e-mail prérempli. Trop long pour Windows : le message est copié, l'e-mail s'ouvre avec le destinataire et l'objet. */
export function MailLink({ mail, label }: { mail: PrefilledMail; label: string }) {
  return (
    <a
      href={mailHref(mail)}
      className={buttonClass("secondary", "sm")}
      data-mail-link
      onClick={async (e) => {
        if (!tooLongForMailLink(mail, navigator.userAgent)) return;
        e.preventDefault();
        if (await copyText(mail.body, null))
          showToast("Message trop long pour s'écrire tout seul : il est copié, collez-le (Ctrl + V).", "ok", 15_000);
        window.location.href = mailHref(mail, "");
      }}
    >
      <Mail className="h-4 w-4" aria-hidden /> {label}
    </a>
  );
}
