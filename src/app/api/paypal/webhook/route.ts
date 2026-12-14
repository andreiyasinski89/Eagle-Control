import { NextResponse, type NextRequest } from "next/server";
import { readText } from "@/server/http/limits";
import { verifyWebhook } from "@/server/integrations/paypal";
import { handlePaypalEvent } from "@/server/services/paypal-billing";

export const dynamic = "force-dynamic";

/** PayPal webhook. Every call is checked with PayPal itself (signature against our webhook id) before anything is read from it. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const raw = await readText(req, 512_000).catch(() => null);
  if (raw === null) return NextResponse.json({ error: "too_large" }, { status: 413 });
  let event: Parameters<typeof handlePaypalEvent>[0];
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  try {
    if (!(await verifyWebhook(req.headers, event))) return NextResponse.json({ error: "bad_signature" }, { status: 400 });
    return NextResponse.json({ result: await handlePaypalEvent(event) });
  } catch (e) {
    console.error("paypal event failed", event?.id, e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "failed" }, { status: 500 }); // PayPal retries; the event id is kept only after a successful write
  }
}
