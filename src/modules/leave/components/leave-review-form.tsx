"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  assignLeaveReviewerAction,
  reviewLeaveAction,
  type LeaveReviewFormState,
} from "@/modules/leave/actions";

const initialState: LeaveReviewFormState = {};
const fieldClass =
  "border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-lg border px-2.5 py-1.5 text-base outline-none focus-visible:ring-3 md:text-sm";

export function LeaveReviewForm({
  requestId,
  stage,
  proofRequired,
  recalculationRequired,
}: {
  requestId: string;
  stage: "hr" | "manager";
  proofRequired: boolean;
  recalculationRequired: boolean;
}) {
  const [state, action, pending] = useActionState(
    reviewLeaveAction,
    initialState,
  );
  const [selectedDecision, setDecision] = useState("approve");
  const decision = recalculationRequired ? "reject" : selectedDecision;

  return (
    <form
      action={action}
      aria-busy={pending}
      onReset={(event) => event.preventDefault()}
    >
      {state.error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {state.error}
        </p>
      )}
      <fieldset disabled={pending} className="space-y-3">
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="stage" value={stage} />
        <div className="space-y-2 sm:max-w-52">
          <Label htmlFor={`decision-${requestId}`}>Decision</Label>
          <select
            id={`decision-${requestId}`}
            name="decision"
            value={decision}
            onChange={(event) => setDecision(event.target.value)}
            className={fieldClass}
          >
            <option value="approve" disabled={recalculationRequired}>
              Approve
            </option>
            <option value="reject">Reject</option>
          </select>
        </div>
        {decision === "reject" ? (
          <div className="space-y-2">
            <Label htmlFor={`reason-${requestId}`}>Reason for rejection</Label>
            <textarea
              id={`reason-${requestId}`}
              name="reason"
              required
              maxLength={2000}
              rows={2}
              className={fieldClass}
            />
          </div>
        ) : proofRequired ? (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="proofReviewed"
              className="mt-1"
              required
            />
            I reviewed the Sick Leave proof offline.
          </label>
        ) : null}
        <Button
          type="submit"
          variant={decision === "reject" ? "destructive" : "default"}
          disabled={pending}
        >
          {pending
            ? "Saving…"
            : decision === "reject"
              ? "Reject request"
              : "Approve request"}
        </Button>
      </fieldset>
    </form>
  );
}

export function LeaveReviewerAssignment({
  requestId,
  reviewers,
}: {
  requestId: string;
  reviewers: { id: string; label: string }[];
}) {
  const [state, action, pending] = useActionState(
    assignLeaveReviewerAction,
    initialState,
  );
  if (!reviewers.length) {
    return (
      <p className="text-muted-foreground text-sm">
        No eligible reviewer is available.
      </p>
    );
  }

  return (
    <form
      action={action}
      aria-busy={pending}
      onReset={(event) => event.preventDefault()}
      className="space-y-2"
    >
      {state.error && (
        <p role="alert" className="text-destructive text-sm">
          {state.error}
        </p>
      )}
      <input type="hidden" name="requestId" value={requestId} />
      <Label htmlFor={`reviewer-${requestId}`}>Second reviewer</Label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <select
          id={`reviewer-${requestId}`}
          name="reviewerId"
          required
          defaultValue=""
          className={`${fieldClass} sm:max-w-xs`}
          disabled={pending}
        >
          <option value="" disabled>
            Choose a reviewer
          </option>
          {reviewers.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Assigning…" : "Assign reviewer"}
        </Button>
      </div>
    </form>
  );
}
