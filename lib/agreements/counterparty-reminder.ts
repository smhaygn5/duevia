export type ReminderMilestone = {
  dueAt: number | null;
  position: number;
  reviewDays: number;
  status: string;
  submittedAt?: number | null;
  title: string;
};

export type CounterpartyReminder = {
  action: string;
  deadline: number | null;
  message: string;
  targetRole: "client" | "provider";
};

function formatDeadline(value: number | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

function deadlineLine(value: number | null, label: string) {
  const formatted = formatDeadline(value);
  return formatted ? ` ${label} ${formatted}.` : "";
}

export function counterpartyReminder(input: {
  agreementRef: string;
  agreementStatus: string;
  agreementTitle: string;
  counterparty: string;
  currentRole: "client" | "provider";
  milestone?: ReminderMilestone | null;
  url: string;
}): CounterpartyReminder | null {
  const milestone = input.milestone;
  const agreementWaitingForFunding = input.agreementStatus.toLowerCase().includes("awaiting");
  let action: string;
  let deadline: number | null = null;
  let targetRole: "client" | "provider";

  if (agreementWaitingForFunding) {
    targetRole = "client";
    action = "fund the agreement";
  } else if (milestone?.status === "submitted") {
    targetRole = "client";
    action = `review milestone ${String(milestone.position).padStart(2, "0")} — ${milestone.title}`;
    deadline = milestone.submittedAt && milestone.reviewDays > 0
      ? milestone.submittedAt + milestone.reviewDays * 86_400_000
      : null;
  } else if (milestone && ["pending", "in_progress", "changes_requested"].includes(milestone.status)) {
    targetRole = "provider";
    action = milestone.status === "changes_requested"
      ? `revise and resubmit milestone ${String(milestone.position).padStart(2, "0")} — ${milestone.title}`
      : `prepare and submit milestone ${String(milestone.position).padStart(2, "0")} — ${milestone.title}`;
    deadline = milestone.dueAt;
  } else {
    return null;
  }

  if (targetRole === input.currentRole) return null;

  const deadlineLabel = milestone?.status === "submitted" ? "The review window ends" : "The delivery date is";
  return {
    action,
    deadline,
    targetRole,
    message: `Hi ${input.counterparty}, Duevia agreement “${input.agreementTitle}” (${input.agreementRef}) is waiting for your action: ${action}.${deadlineLine(deadline, deadlineLabel)} Open the private workspace here: ${input.url}`,
  };
}
