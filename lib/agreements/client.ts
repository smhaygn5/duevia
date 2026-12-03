import { getAddress, type Address, type Hex } from "viem";
import type { EscrowDeploymentConfig } from "@/lib/contracts/duevia";
import {
  agreementOnchainRef,
  milestoneOnchainRef,
} from "@/lib/agreements/onchain-proof";

export type AgreementRecord = {
  public_ref: string;
  contract_address: Address | null;
  agreement_hash: string;
  title: string;
  creator_role: "client" | "provider";
  current_role: "client" | "provider";
  client_address: Address | null;
  provider_address: Address | null;
  counterparty_name: string;
  currency: "USDC";
  total_amount_minor: string;
  total_amount: string;
  state: string;
  chain_id: number;
  funded_tx_hash: Hex | null;
  version: number;
  created_at: number;
  updated_at: number;
};

export type MilestoneRecord = {
  id: string;
  position: number;
  milestone_hash: string;
  title: string;
  description: string;
  amount_minor: string;
  amount: string;
  due_at: number;
  review_window_seconds: number;
  revision_limit: number;
  acceptance_checklist: string | null;
  revisions_used: number;
  state: string;
  released_amount_minor: string;
  released_tx_hash: Hex | null;
};

export type ActivityRecord = {
  type: string;
  detail: string | null;
  tx_hash: Hex | null;
  occurred_at: number;
  milestone_position: number | null;
};

export type AgreementPayload = {
  agreement: AgreementRecord;
  milestones: MilestoneRecord[];
  activities: ActivityRecord[];
  submissions: Array<{
    id: string;
    milestone_id: string;
    milestone_position: number;
    submission_hash: Hex;
    note: string | null;
    submitted_at: number;
    tx_hash: Hex;
  }>;
  deliverables: Array<{
    id: string;
    submission_id: string;
    original_name: string;
    media_type: string;
    size_bytes: number;
    content_hash: string;
  }>;
};

const agreementCache = new Map<
  string,
  {
    expiresAt: number;
    promise: Promise<AgreementPayload>;
  }
>();

export function invalidateAgreementCache(publicRef: string) {
  agreementCache.delete(publicRef.toUpperCase());
}

async function requestAgreement(publicRef: string): Promise<AgreementPayload> {
  const response = await fetch(`/api/agreements/${publicRef}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const payload = (await response.json()) as AgreementPayload & {
    message?: string;
  };
  if (!response.ok || !payload.agreement || !payload.milestones) {
    throw new Error(payload.message ?? "Agreement could not be loaded.");
  }
  return payload;
}

export function loadAgreement(
  publicRef: string,
  options: { fresh?: boolean } = {},
): Promise<AgreementPayload> {
  const key = publicRef.toUpperCase();
  const existing = agreementCache.get(key);
  if (!options.fresh && existing && existing.expiresAt > Date.now()) {
    return existing.promise;
  }

  const promise = requestAgreement(publicRef).catch((error) => {
    const current = agreementCache.get(key);
    if (current?.promise === promise) agreementCache.delete(key);
    throw error;
  });
  agreementCache.set(key, {
    expiresAt: Date.now() + 15_000,
    promise,
  });
  return promise;
}

export function getCurrentMilestone(milestones: MilestoneRecord[]) {
  return (
    milestones.find((milestone) =>
      ["submitted", "in_progress", "pending", "changes_requested"].includes(
        milestone.state,
      ),
    ) ?? milestones.at(-1)
  );
}

export function escrowConfigFromAgreement(
  payload: AgreementPayload,
): EscrowDeploymentConfig {
  const { agreement, milestones } = payload;
  if (!agreement.client_address || !agreement.provider_address) {
    throw new Error("Both parties must accept before escrow deployment.");
  }
  return {
    client: getAddress(agreement.client_address),
    provider: getAddress(agreement.provider_address),
    agreementRef: agreementOnchainRef({
      version: agreement.version,
      publicRef: agreement.public_ref,
      agreementHash: agreement.agreement_hash,
    }),
    milestoneRefs: milestones.map((milestone) =>
      milestoneOnchainRef({
        version: agreement.version,
        publicRef: agreement.public_ref,
        milestoneHash: milestone.milestone_hash,
      }),
    ),
    amounts: milestones.map((milestone) => BigInt(milestone.amount_minor)),
    dueDates: milestones.map((milestone) =>
      BigInt(Math.floor(milestone.due_at / 1_000)),
    ),
    reviewWindows: milestones.map(
      (milestone) => milestone.review_window_seconds,
    ),
    revisionLimits: milestones.map((milestone) => milestone.revision_limit),
    nonDeliveryGracePeriod: 2n * 24n * 60n * 60n,
  };
}
