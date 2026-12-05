import assert from "node:assert/strict";
import test from "node:test";
import { counterpartyReminder } from "../lib/agreements/counterparty-reminder";

const base = {
  agreementRef: "DV-2048",
  agreementStatus: "Active",
  agreementTitle: "Website refresh",
  counterparty: "Morgan",
  url: "https://duevia.test/app/agreements/dv-2048",
} as const;

test("gives the provider a client review reminder with its actual review deadline", () => {
  const reminder = counterpartyReminder({
    ...base,
    currentRole: "provider",
    milestone: {
      dueAt: Date.parse("2026-12-01T00:00:00.000Z"),
      position: 2,
      reviewDays: 3,
      status: "submitted",
      submittedAt: Date.parse("2026-12-04T00:00:00.000Z"),
      title: "Build",
    },
  });
  assert.equal(reminder?.targetRole, "client");
  assert.equal(reminder?.deadline, Date.parse("2026-12-07T00:00:00.000Z"));
  assert.match(reminder?.message ?? "", /review milestone 02 — Build/i);
  assert.match(reminder?.message ?? "", /Dec 7, 2026/);
  assert.match(reminder?.message ?? "", /duevia\.test/);
});

test("gives the client a provider delivery reminder but never a reminder for themselves", () => {
  const milestone = {
    dueAt: Date.parse("2026-12-10T00:00:00.000Z"),
    position: 1,
    reviewDays: 3,
    status: "changes_requested",
    title: "Discovery",
  };
  const reminder = counterpartyReminder({ ...base, currentRole: "client", milestone });
  assert.equal(reminder?.targetRole, "provider");
  assert.match(reminder?.message ?? "", /revise and resubmit/i);
  assert.equal(counterpartyReminder({ ...base, currentRole: "provider", milestone }), null);
});

test("asks the provider to remind the client to fund an awaiting agreement", () => {
  const reminder = counterpartyReminder({
    ...base,
    agreementStatus: "Awaiting funding",
    currentRole: "provider",
    milestone: null,
  });
  assert.equal(reminder?.action, "fund the agreement");
  assert.match(reminder?.message ?? "", /waiting for your action/i);
});
