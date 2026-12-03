"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Fingerprint,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { formatUnits, parseUnits } from "viem";
import { demoAgreement, demoDelivery } from "@/lib/demo-data";
import {
  getCurrentMilestone,
  loadAgreement,
  type AgreementPayload,
} from "@/lib/agreements/client";
import {
  syncAgreementTransaction,
  writeEscrowAction,
} from "@/lib/contracts/duevia";
import { isApprovalChecklistComplete } from "@/lib/agreements/approval-checklist";
import { getSubmissionVersions } from "@/lib/agreements/versioned-deliverables";
import { contentHashLabel } from "@/lib/agreements/delivery-integrity";
import { reviewWindow } from "@/lib/agreements/review-window";
import { useWallet } from "./wallet-provider";

type ReviewState = "review" | "changes" | "approve" | "partial";

function checklistFromMilestone(value: unknown, fallback = "Delivery matches the agreed milestone scope.") {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
      return parsed.map((label) => ({ label, complete: true }));
    }
  } catch {
    // Agreements created before checklists retain their scope review.
  }
  return [{ label: fallback, complete: true }];
}

export function ReviewPanel({ agreementRef }: { agreementRef: string }) {
  const router = useRouter();
  const wallet = useWallet();
  const [state, setState] = useState<ReviewState>("review");
  const [feedback, setFeedback] = useState("");
  const [partialAmount, setPartialAmount] = useState("");
  const [checkedChecklist, setCheckedChecklist] = useState<string[]>([]);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string | null>(
    null,
  );
  const [changesSent, setChangesSent] = useState(false);
  const [agreementData, setAgreementData] = useState<AgreementPayload | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const isDemo = agreementRef.toUpperCase() === demoAgreement.publicRef;
  const partialReleaseEnabled = process.env.NEXT_PUBLIC_DUEVIA_PARTIAL_RELEASES === "true";
  const currentMilestone = agreementData
    ? getCurrentMilestone(agreementData.milestones)
    : null;
  const submission = agreementData?.submissions.find(
    (item) => item.milestone_position === currentMilestone?.position,
  );
  const currentRealDeliverables =
    agreementData?.deliverables.filter(
      (item) => item.submission_id === submission?.id,
    ) ?? [];

  useEffect(() => {
    if (isDemo || !wallet.authenticated) return;
    void loadAgreement(agreementRef)
      .then(setAgreementData)
      .catch((loadError: unknown) =>
        setError(
          loadError instanceof Error
            ? loadError.message
            : "The delivery could not be loaded.",
        ),
      );
  }, [agreementRef, isDemo, wallet.authenticated]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  async function requestChanges(event: FormEvent) {
    event.preventDefault();
    if (!feedback.trim()) return;
    setError(null);
    if (isDemo) {
      setChangesSent(true);
      return;
    }
    if (
      !wallet.address ||
      !agreementData ||
      !currentMilestone ||
      !agreementData.agreement.contract_address
    ) {
      setError("The signed-in client and active escrow are required.");
      return;
    }
    if (agreementData.agreement.current_role !== "client") {
      setError("Only the client wallet can request changes.");
      return;
    }
    setBusy(true);
    try {
      await wallet.switchToArc();
      const receipt = await writeEscrowAction(
        wallet.address,
        agreementData.agreement.contract_address,
        {
          name: "requestChanges",
          args: [BigInt(currentMilestone.position - 1)],
        },
      );
      await syncAgreementTransaction(
        agreementRef,
        receipt,
        undefined,
        feedback.trim(),
      );
      setChangesSent(true);
    } catch (reviewError) {
      setError(
        reviewError instanceof Error
          ? reviewError.message
          : "The change request could not be confirmed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmRelease() {
    setError(null);
    if (!checklistComplete) {
      setError("Review every checklist item before releasing this milestone.");
      return;
    }
    if (isDemo) {
      router.push("/app/receipts/demo");
      return;
    }
    if (
      !wallet.address ||
      !agreementData ||
      !currentMilestone ||
      !agreementData.agreement.contract_address
    ) {
      setError("The signed-in client and active escrow are required.");
      return;
    }
    if (agreementData.agreement.current_role !== "client") {
      setError("Only the client wallet can approve and release settlement.");
      return;
    }
    setBusy(true);
    try {
      await wallet.switchToArc();
      const receipt = await writeEscrowAction(
        wallet.address,
        agreementData.agreement.contract_address,
        {
          name: "approveAndRelease",
          args: [BigInt(currentMilestone.position - 1)],
        },
      );
      await syncAgreementTransaction(
        agreementRef,
        receipt,
        undefined,
        undefined,
        approvalChecklist.map((item) => item.label),
      );
      router.push(`/app/receipts/${receipt.transactionHash}`);
    } catch (releaseError) {
      setError(
        releaseError instanceof Error
          ? releaseError.message
          : "The release could not be confirmed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmPartialRelease() {
    setError(null);
    if (!checklistComplete) {
      setError("Review every checklist item before releasing part of this milestone.");
      return;
    }
    if (isDemo) {
      router.push("/app/receipts/demo");
      return;
    }
    if (
      !wallet.address ||
      !agreementData ||
      !currentMilestone ||
      !agreementData.agreement.contract_address
    ) {
      setError("The signed-in client and active escrow are required.");
      return;
    }
    if (agreementData.agreement.current_role !== "client") {
      setError("Only the client wallet can approve a partial settlement release.");
      return;
    }

    let amountMinor: bigint;
    try {
      amountMinor = parseUnits(partialAmount.trim(), 6);
    } catch {
      setError("Enter a valid USDC amount with up to six decimal places.");
      return;
    }
    if (amountMinor <= 0n || amountMinor >= remainingAmountMinor) {
      setError(`Enter an amount greater than 0 and below ${remainingAmount}. Use full approval to release the rest.`);
      return;
    }

    setBusy(true);
    try {
      await wallet.switchToArc();
      const receipt = await writeEscrowAction(
        wallet.address,
        agreementData.agreement.contract_address,
        {
          name: "approvePartialRelease",
          args: [BigInt(currentMilestone.position - 1), amountMinor],
        },
      );
      await syncAgreementTransaction(
        agreementRef,
        receipt,
        undefined,
        undefined,
        approvalChecklist.map((item) => item.label),
      );
      router.push(`/app/receipts/${receipt.transactionHash}`);
    } catch (releaseError) {
      setError(
        releaseError instanceof Error
          ? releaseError.message
          : "The partial release could not be confirmed.",
      );
    } finally {
      setBusy(false);
    }
  }

  const milestoneTitle = currentMilestone?.title ?? "Product build";
  const milestonePosition = currentMilestone?.position ?? 2;
  const milestoneCount = agreementData?.milestones.length ?? 3;
  const amount = currentMilestone
    ? `${Number(currentMilestone.amount).toLocaleString()} USDC`
    : demoDelivery.amount;
  const milestoneAmountMinor = currentMilestone
    ? BigInt(currentMilestone.amount_minor)
    : 0n;
  const alreadyReleasedMinor = currentMilestone
    ? BigInt(currentMilestone.released_amount_minor ?? "0")
    : 0n;
  const remainingAmountMinor = milestoneAmountMinor - alreadyReleasedMinor;
  const remainingAmount = currentMilestone
    ? `${Number(formatUnits(remainingAmountMinor, 6)).toLocaleString()} USDC`
    : demoDelivery.amount;
  const partialReleaseMax = currentMilestone && remainingAmountMinor > 1n
    ? formatUnits(remainingAmountMinor - 1n, 6)
    : undefined;
  const provider = agreementData?.agreement.provider_address
    ? `${agreementData.agreement.provider_address.slice(0, 6)}…${agreementData.agreement.provider_address.slice(-4)}`
    : demoDelivery.provider;
  const submittedAt = submission
    ? new Date(submission.submitted_at).toLocaleString("en", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      })
    : demoDelivery.submittedAt;
  const closesAt =
    submission && currentMilestone
      ? new Date(
          submission.submitted_at +
            currentMilestone.review_window_seconds * 1_000,
        ).toLocaleString("en", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        })
      : demoDelivery.reviewDeadline;
  const reviewTiming = submission && currentMilestone
    ? reviewWindow(submission.submitted_at, currentMilestone.review_window_seconds, now)
    : {
        state: "open" as const,
        label: demoAgreement.reviewDeadline,
        detail: "Sample review time for the guided demo.",
      };
  const summary =
    submission?.note?.split("\n\n")[0] ?? demoDelivery.summary;
  const currentDeliverables = isDemo
    ? demoDelivery.deliverables.map((item) => ({
        id: item.id,
        name: item.name,
        meta: item.meta,
        href: null,
        contentHash: `demo-${item.id}-delivery-integrity-record`,
      }))
    : currentRealDeliverables.map((item) => ({
        id: item.id,
        name: item.original_name,
        meta: `${Math.max(item.size_bytes / 1_048_576, 0.01).toFixed(2)} MB`,
        href: `/api/deliverables/${item.id}`,
        contentHash: item.content_hash,
      }));
  const criteria = isDemo
    ? demoDelivery.criteria
    : checklistFromMilestone(
        currentMilestone?.acceptance_checklist,
        currentMilestone?.description,
      );
  const submissionVersions = isDemo
    ? [
        {
          id: "demo-current-submission",
          milestone_position: milestonePosition,
          submitted_at: 0,
          note: demoDelivery.summary,
          version: 1,
          isLatest: true,
        },
      ]
    : getSubmissionVersions(
        agreementData?.submissions ?? [],
        currentMilestone?.position ?? milestonePosition,
      );
  const viewedSubmissionId = selectedSubmissionId ?? submissionVersions[0]?.id;
  const viewedSubmission = submissionVersions.find(
    (item) => item.id === viewedSubmissionId,
  );
  const viewedSubmittedAt =
    viewedSubmission && !isDemo
      ? new Date(viewedSubmission.submitted_at).toLocaleString("en", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "UTC",
        })
      : submittedAt;
  const viewedDeliverables = isDemo
    ? currentDeliverables
    : (agreementData?.deliverables ?? [])
        .filter((item) => item.submission_id === viewedSubmissionId)
        .map((item) => ({
          id: item.id,
          name: item.original_name,
          meta: `${Math.max(item.size_bytes / 1_048_576, 0.01).toFixed(2)} MB`,
          href: `/api/deliverables/${item.id}`,
          contentHash: item.content_hash,
        }));
  const revisionsRemaining = Math.max(
    (currentMilestone?.revision_limit ?? 1) -
      (currentMilestone?.revisions_used ?? 0),
    0,
  );
  const approvalChecklist = [
    {
      id: "delivery",
      label: "I reviewed the submitted delivery package.",
      available: currentDeliverables.length > 0,
    },
    ...criteria.map((criterion, index) => ({
      id: `criterion-${index}`,
      label: `I verified: ${criterion.label}`,
      available: criterion.complete,
    })),
    {
      id: "revisions",
      label:
        revisionsRemaining > 0
          ? `${revisionsRemaining} revision ${revisionsRemaining === 1 ? "remains" : "remain"} available before release.`
          : "The agreed revision limit has been used.",
      available: true,
    },
    {
      id: "settlement",
      label: `I understand this approval releases the selected USDC amount on Arc Testnet.`,
      available: true,
    },
  ];
  const checklistComplete = isApprovalChecklistComplete(
    approvalChecklist,
    checkedChecklist,
  );

  function toggleChecklistItem(id: string) {
    setCheckedChecklist((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  async function copyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      window.setTimeout(() => setCopiedHash(null), 1_800);
    } catch {
      setError("The integrity hash could not be copied. Please copy it from the manifest.");
    }
  }

  if (changesSent) {
    return (
      <section className="decision-result">
        <span className="decision-result-icon warning">
          <AlertTriangle size={26} />
        </span>
        <p>Changes requested</p>
        <h1>The provider has a clear path to the next revision.</h1>
        <span>
          The milestone remains protected in escrow. One revision is available
          before the parties choose a recovery path.
        </span>
        <div className="decision-note">
          <small>Your review note</small>
          <p>{feedback}</p>
        </div>
        <Link
          className="button button-primary"
          href={`/app/agreements/${agreementRef.toLowerCase()}`}
        >
          Back to agreement
        </Link>
      </section>
    );
  }

  return (
    <>
      <Link
        className="page-back"
        href={`/app/agreements/${agreementRef.toLowerCase()}`}
      >
        <ArrowLeft size={15} />
        Back to agreement
      </Link>

      <div className="review-heading">
        <div>
          <p className="eyebrow">
            Review milestone {milestonePosition} of {milestoneCount}
          </p>
          <h1>{milestoneTitle}</h1>
          <p>
            Compare the delivery with the agreed criteria before releasing
            settlement.
          </p>
        </div>
        <div className={`review-clock ${reviewTiming.state}`}>
          <span>Review window</span>
          <strong>{reviewTiming.label}</strong>
          <small>Closes {closesAt}</small>
          <p>{reviewTiming.detail}</p>
        </div>
      </div>

      <section className="review-layout">
        <div className="review-main">
          <article className="panel delivery-card">
            <header className="panel-header">
              <div>
                <span>Submitted by {provider}</span>
                <h2>Delivery package</h2>
                <p>{viewedSubmittedAt}</p>
              </div>
              <span className="status-badge status-submitted">
                Version {viewedSubmission?.version ?? 1}
              </span>
            </header>
            <p className="delivery-summary">
              {viewedSubmission?.note?.split("\n\n")[0] ?? summary}
            </p>
            <section className="deliverable-version-history" aria-label="Delivery versions">
              <div>
                <span>Delivery versions</span>
                <small>
                  {submissionVersions.length === 1
                    ? "This is the first submitted version."
                    : "Earlier versions remain available for review."}
                </small>
              </div>
              <nav aria-label="Choose a delivery version">
                {submissionVersions.map((version) => (
                  <button
                    className={version.id === viewedSubmissionId ? "active" : ""}
                    key={version.id}
                    type="button"
                    onClick={() => setSelectedSubmissionId(version.id)}
                  >
                    V{version.version}
                    {version.isLatest ? " · Current" : ""}
                  </button>
                ))}
              </nav>
            </section>
            <div className="deliverable-list">
              {viewedDeliverables.map((deliverable, index) => (
                <div className="deliverable-row" key={deliverable.id}>
                  <span className="file-icon">
                    {index === 2 ? <ExternalLink size={17} /> : <FileText size={17} />}
                  </span>
                  <div>
                    <strong>{deliverable.name}</strong>
                    <small>{deliverable.meta}</small>
                  </div>
                  {deliverable.href ? (
                    <a
                      href={deliverable.href}
                      aria-label={`Download ${deliverable.name}`}
                    >
                      <Download size={16} />
                    </a>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Open ${deliverable.name}`}
                      title="Demo deliverable"
                    >
                      <Download size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <section className="delivery-integrity" aria-label="Delivery integrity manifest">
              <header>
                <span><Fingerprint size={16} /></span>
                <div>
                  <strong>Delivery integrity manifest</strong>
                  <p>Each uploaded file is identified by its SHA-256 content hash.</p>
                </div>
              </header>
              <div>
                {viewedDeliverables.map((deliverable) => (
                  <div className="delivery-integrity-row" key={`${deliverable.id}-hash`}>
                    <small>{deliverable.name}</small>
                    <code title={deliverable.contentHash}>{contentHashLabel(deliverable.contentHash)}</code>
                    <button
                      type="button"
                      onClick={() => void copyHash(deliverable.contentHash)}
                      aria-label={`Copy integrity hash for ${deliverable.name}`}
                    >
                      <Copy size={14} />
                      {copiedHash === deliverable.contentHash ? "Copied" : "Copy"}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </article>

          <article className="panel criteria-card">
            <header className="panel-header">
              <div>
                <h2>Acceptance criteria</h2>
                <p>Confirm each promised outcome is present.</p>
              </div>
              <span>{criteria.length} / {criteria.length}</span>
            </header>
            <div className="criteria-list">
              {criteria.map((criterion) => (
                <div key={criterion.label}>
                  <span>
                    <Check size={15} />
                  </span>
                  <p>{criterion.label}</p>
                  <small>Included in delivery</small>
                </div>
              ))}
            </div>
          </article>
        </div>

        <aside className="review-decision">
          {state === "review" && (
            <>
              <span className="review-decision-icon">
                <ShieldCheck size={22} />
              </span>
              <h2>Choose the next step</h2>
              <p>
                Approval releases exactly {amount}. Requesting
                changes keeps the funds locked.
              </p>
              <div className="review-amount">
                <span>Settlement on approval</span>
                <strong>{amount}</strong>
                <small>To {provider} · Arc Testnet</small>
              </div>
              <button
                className="button button-approve"
                type="button"
                onClick={() => setState("approve")}
              >
                <CheckCircle2 size={17} />
                Approve milestone
              </button>
              {partialReleaseEnabled ? (
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={() => setState("partial")}
                >
                  Release part of this milestone
                </button>
              ) : null}
              <button
                className="button button-reject"
                type="button"
                onClick={() => setState("changes")}
              >
                Request changes
              </button>
            </>
          )}

          {state === "changes" && (
            <form onSubmit={requestChanges}>
              <button
                className="decision-back"
                type="button"
                onClick={() => setState("review")}
              >
                <ArrowLeft size={14} />
                Decision
              </button>
              <h2>Request changes</h2>
              <p>
                Explain what is missing and tie the note to the acceptance
                criteria.
              </p>
              <label className="field">
                <span>Review note</span>
                <textarea
                  required
                  minLength={10}
                  value={feedback}
                  onChange={(event) => setFeedback(event.target.value)}
                  placeholder="Describe the specific changes needed."
                />
              </label>
              <div className="review-warning">
                <AlertTriangle size={16} />
                {Math.max(
                  (currentMilestone?.revision_limit ?? 1) -
                    (currentMilestone?.revisions_used ?? 0),
                  0,
                )} revision is available.
              </div>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button
                className="button button-reject decision-submit"
                disabled={busy}
              >
                {busy ? "Confirming on Arc..." : "Send request"}
              </button>
            </form>
          )}

          {state === "approve" && (
            <>
              <button
                className="decision-back"
                type="button"
                onClick={() => setState("review")}
              >
                <ArrowLeft size={14} />
                Decision
              </button>
              <span className="review-decision-icon approve">
                <CheckCircle2 size={22} />
              </span>
              <h2>Confirm release</h2>
              <p>
                This final confirmation releases the milestone settlement to
                the provider.
              </p>
              <div className="confirm-release">
                <div>
                  <span>Amount</span>
                  <strong>{amount}</strong>
                </div>
                <div>
                  <span>Recipient</span>
                  <strong>{provider}</strong>
                </div>
                <div>
                  <span>Network</span>
                  <strong>Arc Testnet</strong>
                </div>
              </div>
              <section className="approval-checklist" aria-label="Approval checklist">
                <header>
                  <div>
                    <span>Approval checklist</span>
                    <p>Confirm every item before settlement is released.</p>
                  </div>
                  <strong>
                    {checkedChecklist.length} / {approvalChecklist.length}
                  </strong>
                </header>
                <div>
                  {approvalChecklist.map((item) => (
                    <label
                      className={item.available ? "" : "unavailable"}
                      key={item.id}
                    >
                      <input
                        type="checkbox"
                        checked={checkedChecklist.includes(item.id)}
                        disabled={!item.available || busy}
                        onChange={() => toggleChecklistItem(item.id)}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button
                className="button button-approve decision-submit"
                type="button"
                disabled={busy || !checklistComplete}
                onClick={() => void confirmRelease()}
              >
                {busy ? "Confirming on Arc..." : "Confirm and release"}
              </button>
              <small className="decision-footnote">
                {isDemo
                  ? "The demo creates a receipt without moving real funds."
                  : "The confirmed transaction becomes a verifiable receipt."}
              </small>
            </>
          )}

          {state === "partial" && (
            <>
              <button
                className="decision-back"
                type="button"
                onClick={() => setState("review")}
              >
                <ArrowLeft size={14} />
                Decision
              </button>
              <span className="review-decision-icon approve">
                <CheckCircle2 size={22} />
              </span>
              <h2>Release part of the milestone</h2>
              <p>
                Approve completed work now while the remaining amount stays locked
                in this milestone for review or a later release.
              </p>
              <div className="confirm-release">
                <div><span>Milestone value</span><strong>{amount}</strong></div>
                <div><span>Already released</span><strong>{currentMilestone ? `${Number(formatUnits(alreadyReleasedMinor, 6)).toLocaleString()} USDC` : "0 USDC"}</strong></div>
                <div><span>Still protected</span><strong>{remainingAmount}</strong></div>
              </div>
              <label className="field">
                <span>Amount to release now (USDC)</span>
                <input
                  inputMode="decimal"
                  max={partialReleaseMax}
                  min="0.000001"
                  placeholder="0.00"
                  value={partialAmount}
                  onChange={(event) => setPartialAmount(event.target.value)}
                />
                <small>Choose less than the protected balance. Full release advances to the next milestone.</small>
              </label>
              <section className="approval-checklist" aria-label="Partial approval checklist">
                <header>
                  <div>
                    <span>Approval checklist</span>
                    <p>Confirm the completed portion before USDC is released.</p>
                  </div>
                  <strong>{checkedChecklist.length} / {approvalChecklist.length}</strong>
                </header>
                <div>
                  {approvalChecklist.map((item) => (
                    <label className={item.available ? "" : "unavailable"} key={item.id}>
                      <input
                        type="checkbox"
                        checked={checkedChecklist.includes(item.id)}
                        disabled={!item.available || busy}
                        onChange={() => toggleChecklistItem(item.id)}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button
                className="button button-approve decision-submit"
                type="button"
                disabled={busy || !checklistComplete || !partialAmount.trim()}
                onClick={() => void confirmPartialRelease()}
              >
                {busy ? "Confirming on Arc..." : "Confirm partial release"}
              </button>
              <small className="decision-footnote">A partial release does not close the milestone or unlock its remaining USDC.</small>
            </>
          )}
        </aside>
      </section>
    </>
  );
}
