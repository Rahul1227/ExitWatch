import { listDemos } from "@/lib/demos";
import { json } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  return json({ demos: listDemos() });
}
