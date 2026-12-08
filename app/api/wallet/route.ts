import { demoOptions, handleRequest, walletInput } from "@/lib/http";
import { loadWallet } from "@/lib/services";

export const runtime = "nodejs";

export function POST(request: Request) {
  return handleRequest(request, "reads", walletInput, (input) => loadWallet(input.owner, demoOptions(input)));
}
