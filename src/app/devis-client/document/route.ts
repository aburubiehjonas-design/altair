import { QuoteError, publicQuotePdf } from "@/lib/services/finance/quotes";

/** PDF du devis, demandé en POST pour que le jeton n'apparaisse jamais dans une URL. */
export async function POST(req: Request) {
  const f = await req.formData();
  try {
    const { bytes, fileName } = await publicQuotePdf(String(f.get("token") ?? ""));
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${f.get("dl") === "1" ? "attachment" : "inline"}; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    if (e instanceof QuoteError)
      return new Response(e.message, { status: 410, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw e;
  }
}
