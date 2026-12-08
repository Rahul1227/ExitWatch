import { demoOptions, handleRequest, scanInput } from "@/lib/http";
import { runScan } from "@/lib/services";

export const runtime = "nodejs";
export const maxDuration = 30;

export function POST(request: Request) {
  return handleRequest(request, "scans", scanInput, (input) => runScan({
    owner: input.owner,
    assetId: input.assetId,
    thresholdBps: input.thresholdBps,
    scanId: input.scanId,
  }, demoOptions(input)));
}
