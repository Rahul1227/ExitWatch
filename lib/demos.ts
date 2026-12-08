import { isSolanaAddress } from "./address";
import { SOL_MINT, type Demo } from "./types";

export const fixtureThinMint = "11111111111111111111111111111112";
export const thinDemoMint = "7K52aYQW9rWGjwZmQ7o2d1P6E7bji6hSMsqaLy5EcxLh";

const presets = [
  {
    id: "liquid", label: "Liquid control", description: "Compare SOL sale sizes against a liquid market.",
    owner: "H4yiPhdSsmSMJTznXzmZvdqWuhxDRzzkoQMEWXZ6agFZ", assetId: "native",
    fixtureOwner: "11111111111111111111111111111111", fixtureAsset: "native",
  },
  {
    id: "thin", label: "Thin position", description: "Compare sale sizes for a thinly traded PQC holding.",
    owner: "7dD5QNHJnrXt2HyFKLLcbu7ogd1VQ7sHxDoKu1SKXTa4", assetId: `token-2022:${thinDemoMint}`,
    fixtureOwner: "11111111111111111111111111111113", fixtureAsset: `spl-token:${fixtureThinMint}`,
  },
] as const;

export function listDemos(): Demo[] {
  return presets.flatMap((preset): Demo[] => {
    const key = `EXITWATCH_${preset.id.toUpperCase()}_DEMO_`;
    const owner = process.env[`${key}OWNER`]?.trim();
    const assetId = process.env[`${key}ASSET`]?.trim();
    const override = owner && isSolanaAddress(owner) && assetId ? { owner, assetId } : null;
    const live: Demo = {
      id: preset.id, mode: "live", label: preset.label, description: preset.description,
      ...(override ?? { owner: preset.owner, assetId: preset.assetId }),
    };
    if (process.env.EXITWATCH_ENABLE_FIXTURES === "1") {
      return [live, {
        id: `fixture-${preset.id}`,
        owner: preset.fixtureOwner,
        assetId: preset.fixtureAsset,
        mode: "fixture",
        label: preset.label,
        description: preset.description,
      }];
    }
    return [live];
  });
}

export const fixtureOwners = { liquid: presets[0].fixtureOwner, thin: presets[1].fixtureOwner };
export const fixtureMintByOwner: Record<string, string> = {
  [fixtureOwners.liquid]: SOL_MINT,
  [fixtureOwners.thin]: fixtureThinMint,
};
