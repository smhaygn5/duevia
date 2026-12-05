"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Circle,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gauge,
  ListChecks,
  LockKeyhole,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppHeader } from "./app-header";
import { StatusBadge } from "./status-badge";
import { useWallet } from "./wallet-provider";
import { demoAgreement } from "@/lib/demo-data";
import { agreementActivityDigest } from "@/lib/agreements/activity-digest";
import { publicProofUrl } from "@/lib/agreements/public-proof";
import { ChangeOrderPanel } from "./change-order-panel";
import { PayoutRecipientPanel } from "./payout-recipient-panel";
import { DisputeResolutionRoom } from "./dispute-resolution-room";
import { agreementBriefFilename, agreementBriefText } from "@/lib/agreements/brief-export";
import { deliveryPulse } from "@/lib/agreements/delivery-pulse";
import { counterpartyReminder } from "@/lib/agreements/counterparty-reminder";
import { ARC } from "@/lib/arc/config";

type DetailModel = {
  publicRef: string;
  title: string;
  status: string;
  total: string;
  locked: string;
  released: string;
  counterparty: string;
  currentRole: "client" | "provider";
  contractAddress: string | null;
  milestones: Array<{
    position: number;
    title: string;
    description: string;
    amount: string;
    releasedAmount: string;
    status: string;
    due: string;
    dueAt: number | null;
    reviewDays: number;
    /** When the latest synced submission was recorded (ms), if any. */
    submittedAt?: number | null;
    revisionLimit: number;
    releasedTxHash: string | null;
    dependencyPosition: number | null;
    acceptanceChecklist: string[];
  }>;
  activities: Array<{
    type: string;
    title: string;
    detail: string;
    time: string;
    tone: string;
    txHash: string | null;
  }>;
};

const demoModel: DetailModel = {
  publicRef: demoAgreement.publicRef,
  title: demoAgreement.title,
  status: demoAgreement.status,
  total: demoAgreement.total,
  locked: demoAgreement.locked,
  released: demoAgreement.released,
  counterparty: demoAgreement.client,
  currentRole: "client",
  contractAddress: demoAgreement.contractAddress,
  milestones: demoAgreement.milestones.map((milestone) => ({
    ...milestone,
    releasedAmount: milestone.status === "released" ? milestone.amount : "0",
    dueAt: Date.parse(milestone.due),
    dependencyPosition: null,
    acceptanceChecklist: [milestone.description],
    releasedTxHash: null,
  })),
  activities: demoAgreement.activities.map((activity, index) => ({
    ...activity,
    type: [
      "milestone.submitted",
      "milestone.released",
      "agreement.funded",
      "agreement.accepted",
    ][index] ?? "agreement.recorded",
    txHash: null,
  })),
};

function titleCase(value: string) {
  return value
    .split("_")
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(" ");
}

function activityTitle(type: string) {
  return titleCase(type.replace(".", "_"));
}

function parseChecklist(value: unknown, fallback: string) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
      ? parsed
      : [fallback];
  } catch {
    return [fallback];
  }
}

export function AgreementDetail({ agreementRef }: { agreementRef: string }) {
  const wallet = useWallet();
  const isDemo = agreementRef.toUpperCase() === demoAgreement.publicRef;
  const [detail, setDetail] = useState<DetailModel | null>(
    isDemo ? demoModel : null,
  );
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [proofCopyState, setProofCopyState] = useState<"idle" | "copied" | "error">("idle");
  const [reminderCopyState, setReminderCopyState] = useState<"idle" | "copied" | "error">("idle");

  async function copyProofLink(publicRef: string) {
    try {
      const link = new URL(publicProofUrl(publicRef), window.location.origin).toString();
      await navigator.clipboard.writeText(link);
      setProofCopyState("copied");
      window.setTimeout(() => setProofCopyState("idle"), 1_800);
    } catch {
      setProofCopyState("error");
      window.setTimeout(() => setProofCopyState("idle"), 3_500);
    }
  }

  function downloadBrief(model: DetailModel, nextStep: string) {
    const text = agreementBriefText({
      counterparty: model.counterparty,
      generatedAt: new Date().toISOString(),
      milestones: model.milestones,
      nextStep,
      publicRef: model.publicRef,
      released: model.released,
      status: model.status,
      title: model.title,
      total: model.total,
    });
    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = agreementBriefFilename(model);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function copyCounterpartyReminder(message: string) {
    try {
      await navigator.clipboard.writeText(message);
      setReminderCopyState("copied");
      window.setTimeout(() => setReminderCopyState("idle"), 1_800);
    } catch {
      setReminderCopyState("error");
      window.setTimeout(() => setReminderCopyState("idle"), 3_500);
    }
  }

  useEffect(() => {
    if (isDemo) return;
    if (!wallet.authenticated) return;

    void fetch(`/api/agreements/${agreementRef}`, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as {
          agreement?: Record<string, string | number | null>;
          milestones?: Array<Record<string, string | number | null>>;
          activities?: Array<Record<string, string | number | null>>;
          submissions?: Array<Record<string, string | number | null>>;
          message?: string;
        };
        if (!response.ok || !data.agreement || !data.milestones) {
          throw new Error(data.message ?? "Agreement not found.");
        }
        const released = data.milestones
          .reduce((sum, milestone) => sum + Number(milestone.released_amount_minor ?? 0) / 1_000_000, 0);
        const total = Number(data.agreement.total_amount ?? 0);
        setDetail({
          publicRef: String(data.agreement.public_ref),
          title: String(data.agreement.title),
          status: titleCase(String(data.agreement.state)),
          total: total.toLocaleString(),
          released: released.toLocaleString(),
          locked: Math.max(total - released, 0).toLocaleString(),
          counterparty: String(data.agreement.counterparty_name),
          currentRole: String(data.agreement.current_role) as
            | "client"
            | "provider",
          contractAddress: data.agreement.contract_address
            ? String(data.agreement.contract_address)
            : null,
          milestones: data.milestones.map((milestone) => ({
            position: Number(milestone.position),
            title: String(milestone.title),
            description: String(milestone.description),
            amount: Number(milestone.amount ?? 0).toLocaleString(),
            releasedAmount: (Number(milestone.released_amount_minor ?? 0) / 1_000_000).toLocaleString(),
            status: String(milestone.state),
            due: new Date(Number(milestone.due_at)).toLocaleDateString("en", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }),
            dueAt: Number(milestone.due_at),
            reviewDays: Number(milestone.review_window_seconds) / 86_400,
            submittedAt: (() => {
              // Submissions are returned newest first, so the first match is the current one.
              const latest = data.submissions?.find((submission) => Number(submission.milestone_position) === Number(milestone.position));
              return latest?.submitted_at == null ? null : Number(latest.submitted_at);
            })(),
            revisionLimit: Number(milestone.revision_limit),
            releasedTxHash: milestone.released_tx_hash ? String(milestone.released_tx_hash) : null,
            dependencyPosition: milestone.dependency_position ? Number(milestone.dependency_position) : null,
            acceptanceChecklist: parseChecklist(milestone.acceptance_checklist, String(milestone.description)),
          })),
          activities: (data.activities ?? []).map((activity) => {
            let parsed: Record<string, unknown> = {};
            try {
              parsed = activity.detail
                ? (JSON.parse(String(activity.detail)) as Record<
                    string,
                    unknown
                  >)
                : {};
            } catch {
              parsed = {};
            }
            return {
              type: String(activity.type),
              title: activityTitle(String(activity.type)),
              detail:
                typeof parsed.reviewNote === "string"
                  ? parsed.reviewNote
                  : activity.tx_hash
                    ? `Verified on Arc · ${String(activity.tx_hash).slice(0, 10)}…`
                    : "Recorded in the agreement timeline.",
              time: new Date(Number(activity.occurred_at)).toLocaleString("en", {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              }),
              tone: String(activity.type).includes("released")
                ? "success"
                : activity.tx_hash
                  ? "accent"
                  : "muted",
              txHash: activity.tx_hash ? String(activity.tx_hash) : null,
            };
          }),
        });
      })
      .catch((fetchError: unknown) => {
        setError(
          fetchError instanceof Error
            ? fetchError.message
            : "Agreement could not be loaded.",
        );
      })
      .finally(() => setLoading(false));
  }, [agreementRef, isDemo, wallet.authenticated]);

  if (!isDemo && !wallet.ready) {
    return <div className="page-state">Checking wallet session…</div>;
  }
  if (!isDemo && !wallet.authenticated) {
    return (
      <div className="page-state error-state">
        <h1>Wallet sign-in required</h1>
        <p>Sign in with the wallet that created or accepted this agreement.</p>
        <Link className="button button-quiet" href="/app/agreements">
          Back to agreements
        </Link>
      </div>
    );
  }
  if (loading) {
    return <div className="page-state">Loading agreement…</div>;
  }
  if (!detail) {
    return (
      <div className="page-state error-state">
        <h1>Agreement unavailable</h1>
        <p>{error}</p>
        <Link className="button button-quiet" href="/app/agreements">
          Back to agreements
        </Link>
      </div>
    );
  }

  const current =
    detail.milestones.find((milestone) =>
      ["submitted", "in_progress", "pending", "changes_requested"].includes(
        milestone.status,
      ),
    ) ?? detail.milestones.at(-1);
  const needsFunding = detail.status.toLowerCase().includes("awaiting");
  const needsReview =
    current?.status === "submitted" && detail.currentRole === "client";
  const canFund = needsFunding && detail.currentRole === "client";
  const canSubmit =
    detail.currentRole === "provider" &&
    ["pending", "in_progress", "changes_requested"].includes(
      current?.status ?? "",
    );
  const actionIcon = canFund ? (
    <LockKeyhole size={22} />
  ) : needsReview || canSubmit ? (
    <FileText size={22} />
  ) : (
    <Clock3 size={22} />
  );
  const nextStep = canFund
    ? "Client funding"
    : needsReview
      ? "Client review"
      : canSubmit
        ? "Provider delivery"
        : "Counterparty action";
  const activityDigest = agreementActivityDigest(detail.activities);
  const pulse = deliveryPulse(detail.milestones.map((milestone) => ({
    dueAt: milestone.dueAt,
    position: milestone.position,
    reviewWindowSeconds: Math.round(milestone.reviewDays * 86_400),
    status: milestone.status,
    submittedAt: milestone.submittedAt ?? null,
    title: milestone.title,
  })));
  const reminder = typeof window === "undefined" ? null : counterpartyReminder({
    agreementRef: detail.publicRef,
    agreementStatus: detail.status,
    agreementTitle: detail.title,
    counterparty: detail.counterparty,
    currentRole: detail.currentRole,
    milestone: current,
    url: new URL(`/app/agreements/${detail.publicRef.toLowerCase()}`, window.location.origin).toString(),
  });

  return (
    <>
      <Link className="page-back" href="/app/agreements">
        <ArrowLeft size={15} />
        Agreements
      </Link>
      <AppHeader
        eyebrow={isDemo ? `${detail.publicRef} · Demo agreement` : detail.publicRef}
        title={detail.title}
        description={`With ${detail.counterparty} · Arc Testnet`}
        action={<div className="agreement-header-actions"><StatusBadge status={detail.status} /><button className="button button-secondary agreement-brief-download" type="button" onClick={() => downloadBrief(detail, nextStep)}><Download size={15} />Brief</button>{!isDemo && <Link className="button button-secondary agreement-clone-link" href={`/app/agreements/new?clone=${encodeURIComponent(detail.publicRef)}`}><Copy size={15} />Clone</Link>}</div>}
      />

      {isDemo && (
        <div className="workspace-disclosure workspace-disclosure-demo">
          <strong>Guided demo · fictional agreement</strong>
          <span>
            The parties, balances, milestones, dates, and activity below are
            illustrative. No escrow contract or USDC transfer exists for this
            agreement.
          </span>
        </div>
      )}

      <section className="agreement-detail-grid">
        <div className="agreement-detail-main">
          <div className="agreement-financials">
            <article>
              <span>Total agreement</span>
              <strong>{detail.total}</strong>
              <small>USDC</small>
            </article>
            <article>
              <span>Locked</span>
              <strong>{detail.locked}</strong>
              <small>USDC</small>
            </article>
            <article>
              <span>Released</span>
              <strong>{detail.released}</strong>
              <small>USDC</small>
            </article>
          </div>

          <section className={`delivery-pulse ${pulse.tone}`} aria-label="Delivery pulse">
            <div className="delivery-pulse-heading">
              <span><Gauge size={16} /> Delivery pulse</span>
              <strong>{pulse.label}</strong>
            </div>
            <div className="delivery-pulse-grid">
              <div className="delivery-pulse-progress"><span>{pulse.completionPercent}%</span><small>stages released</small><i><b style={{ width: `${pulse.completionPercent}%` }} /></i></div>
              <p>{pulse.detail}</p>
              <div className="delivery-pulse-stages"><strong>{pulse.releasedStages}/{detail.milestones.length}</strong><small>milestones settled</small></div>
            </div>
          </section>

          <section className="panel milestone-timeline-panel">
            <header className="panel-header">
              <div>
                <h2>Milestones</h2>
                <p>Work progresses sequentially through the agreement.</p>
              </div>
              <span>{detail.milestones.length} stages</span>
            </header>
            <div className="detail-milestones">
              {detail.milestones.map((milestone) => {
                const released = milestone.status === "released";
                const active = milestone === current;
                return (
                  <article
                    className={`detail-milestone${active ? " active" : ""}`}
                    key={milestone.position}
                  >
                    <span className="timeline-line" />
                    <span
                      className={`timeline-node${released ? " released" : ""}`}
                    >
                      {released ? (
                        <Check size={14} />
                      ) : active ? (
                        <Clock3 size={14} />
                      ) : (
                        <Circle size={11} />
                      )}
                    </span>
                    <div className="detail-milestone-copy">
                      <span>
                        {String(milestone.position).padStart(2, "0")} ·{" "}
                        {titleCase(milestone.status)}
                      </span>
                      <h3>{milestone.title}</h3>
                      <p>{milestone.description}</p>
                      <small>
                        Due {milestone.due} · {milestone.reviewDays} day review ·{" "}
                        {milestone.revisionLimit} revision{milestone.revisionLimit === 1 ? "" : "s"}
                        {milestone.dependencyPosition
                          ? ` · requires stage ${String(milestone.dependencyPosition).padStart(2, "0")} approval`
                          : ""}
                      </small>
                      {milestone.releasedTxHash ? <a className="milestone-explorer-link" href={`${ARC.explorerUrl}/tx/${milestone.releasedTxHash}`} target="_blank" rel="noreferrer">View settlement on Arc Explorer <ExternalLink size={12} /></a> : null}
                    </div>
                    <strong>{milestone.releasedAmount !== "0" ? `${milestone.releasedAmount} / ${milestone.amount}` : milestone.amount} USDC</strong>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="panel activity-panel">
            <header className="panel-header">
              <div>
                <h2>Activity</h2>
                <p>Human-readable events linked to verifiable settlement.</p>
              </div>
              <Link className="text-link" href="/app/activity">
                Full activity
              </Link>
            </header>
            <div className="agreement-activity-digest" aria-label="Agreement activity digest">
              <div>
                <span>Recorded</span>
                <strong>{activityDigest.recordedEvents}</strong>
                <small>events</small>
              </div>
              <div>
                <span>Verified</span>
                <strong>{activityDigest.verifiedEvents}</strong>
                <small>Arc proofs</small>
              </div>
              <div>
                <span>Settlement</span>
                <strong>{activityDigest.settlementEvents}</strong>
                <small>events</small>
              </div>
            </div>
            <div className="agreement-activity-summary">
              <strong>{activityDigest.latestEvent ? `Latest: ${activityDigest.latestEvent}` : "No recorded activity"}</strong>
              <p>{activityDigest.summary}</p>
            </div>
            <div className="activity-list">
              {detail.activities.map((activity) => (
                <div className="activity-row" key={`${activity.title}-${activity.time}`}>
                  <span className={`activity-dot ${activity.tone}`} />
                  <div>
                    <strong>{activity.title}</strong>
                    <p>{activity.detail}</p>
                    {activity.txHash ? <a className="activity-explorer-link" href={`${ARC.explorerUrl}/tx/${activity.txHash}`} target="_blank" rel="noreferrer">Open on Arc Explorer <ExternalLink size={12} /></a> : null}
                  </div>
                  <time>{activity.time}</time>
                </div>
              ))}
            </div>
          </section>
          {!isDemo && <ChangeOrderPanel agreementRef={detail.publicRef} />}
          {!isDemo && detail.currentRole === "provider" && detail.contractAddress && <PayoutRecipientPanel escrow={detail.contractAddress as `0x${string}`} />}
          <DisputeResolutionRoom
            agreementRef={detail.publicRef}
            demo={isDemo}
            milestones={detail.milestones.map(({ position, title }) => ({ position, title }))}
          />
        </div>

        <aside className="action-panel">
          <div className="action-panel-kicker">
            <span className="action-label">Action required</span>
            <div className="action-icon">{actionIcon}</div>
          </div>
          {canFund ? (
            <>
              <h2>Fund the agreement</h2>
              <p>
                Lock {detail.total} USDC on Arc so the provider can begin the
                first milestone.
              </p>
              <Link
                className="button button-primary action-primary"
                href={`/app/agreements/${detail.publicRef.toLowerCase()}/fund`}
              >
                Prepare funding
                <ArrowRight size={16} />
              </Link>
            </>
          ) : needsReview ? (
            <>
              <h2>Review milestone {current?.position}</h2>
              <p>
                The provider submitted deliverables. Approval releases{" "}
                {current?.amount} USDC.
              </p>
              <Link
                className="button button-primary action-primary"
                href={`/app/agreements/${detail.publicRef.toLowerCase()}/review`}
              >
                Review delivery
                <ArrowRight size={16} />
              </Link>
            </>
          ) : canSubmit ? (
            <>
              <h2>Prepare the delivery</h2>
              <p>
                Upload files or add links, then submit the current milestone for
                review.
              </p>
              <Link
                className="button button-primary action-primary"
                href={`/app/agreements/${detail.publicRef.toLowerCase()}/submit`}
              >
                Submit milestone
                <ArrowRight size={16} />
              </Link>
            </>
          ) : (
            <>
              <h2>Waiting for the counterparty</h2>
              <p>
                The next action belongs to the{" "}
                {detail.currentRole === "client" ? "provider" : "client"}.
                Duevia will update this agreement after Arc confirms it.
              </p>
            </>
          )}
          {reminder && (
            <section className="counterparty-reminder" aria-label="Counterparty reminder">
              <div>
                <span>Counterparty reminder</span>
                <strong>{reminder.action}</strong>
                <p>Copy a concise, action-aware note and send it through your usual channel.</p>
              </div>
              <button
                className={`counterparty-reminder-copy${reminderCopyState === "error" ? " error" : ""}`}
                type="button"
                onClick={() => void copyCounterpartyReminder(reminder.message)}
              >
                {reminderCopyState === "copied" ? <Check size={14} /> : <Copy size={14} />}
                {reminderCopyState === "copied" ? "Reminder copied" : reminderCopyState === "error" ? "Copy unavailable" : "Copy reminder"}
              </button>
            </section>
          )}
          <div className="action-facts">
            <div>
              <span>Network</span>
              <strong>Arc Testnet</strong>
            </div>
            <div>
              <span>Settlement</span>
              <strong>USDC</strong>
            </div>
            <div>
              <span>Escrow</span>
              <strong>
                {detail.contractAddress
                  ? `${detail.contractAddress.slice(0, 6)}…${detail.contractAddress.slice(-4)}`
                  : "Pending deployment"}
              </strong>
            </div>
            <a href="https://testnet.arcscan.app" target="_blank" rel="noreferrer">
              Open explorer
              <ExternalLink size={13} />
            </a>
            <Link className="public-proof-link" href={publicProofUrl(detail.publicRef)} target="_blank">
              Public proof page
              <ExternalLink size={13} />
            </Link>
            <button className={`public-proof-copy${proofCopyState === "error" ? " error" : ""}`} type="button" onClick={() => void copyProofLink(detail.publicRef)}>
              {proofCopyState === "copied" ? <Check size={13} /> : <Copy size={13} />}
              {proofCopyState === "copied" ? "Proof link copied" : proofCopyState === "error" ? "Copy unavailable" : "Copy proof link"}
            </button>
            <Link
              className="recovery-link"
              href={`/app/agreements/${detail.publicRef.toLowerCase()}/recovery`}
            >
              Cancellation & recovery
              <ArrowRight size={13} />
            </Link>
          </div>
          {current && (
            <section className="agreement-snapshot" aria-label="Agreement snapshot">
              <header>
                <span><ListChecks size={14} /> Agreement snapshot</span>
                <small>Live workspace view</small>
              </header>
              <div className="agreement-snapshot-current">
                <span>Current stage</span>
                <strong>{String(current.position).padStart(2, "0")} of {String(detail.milestones.length).padStart(2, "0")}</strong>
                <p>{current.title}</p>
              </div>
              <dl>
                <div><dt>Stage status</dt><dd>{titleCase(current.status)}</dd></div>
                <div><dt>Due date</dt><dd>{current.due}</dd></div>
                <div><dt>Review window</dt><dd>{current.reviewDays} day{current.reviewDays === 1 ? "" : "s"}</dd></div>
                <div><dt>Next step</dt><dd>{nextStep}</dd></div>
              </dl>
            </section>
          )}
        </aside>
      </section>
    </>
  );
}
