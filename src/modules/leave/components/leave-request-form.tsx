"use client";

import { LeaveDuration, LeaveType } from "@prisma/client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { applyLeaveAction, type LeaveFormState } from "@/modules/leave/actions";
import {
  formatLeaveDays,
  leaveDurationLabels,
  leaveTypeLabels,
  selfServiceLeaveTypes,
} from "@/modules/leave/labels";

const initialState: LeaveFormState = {};
const fieldClass =
  "border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-lg border px-2.5 py-1.5 text-base outline-none focus-visible:ring-3 md:text-sm";

function LeaveRequestFields({ pending }: { pending: boolean }) {
  const [leaveType, setLeaveType] = useState<string>(LeaveType.SICK);
  const [duration, setDuration] = useState<string>(LeaveDuration.FULL_DAY);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const fullDay = duration === LeaveDuration.FULL_DAY;

  return (
    <fieldset disabled={pending} className="space-y-4 disabled:opacity-70">
      <legend className="sr-only">Leave request details</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="leave-type">Leave type</Label>
          <select
            id="leave-type"
            name="leaveType"
            className={fieldClass}
            value={leaveType}
            onChange={(event) => setLeaveType(event.target.value)}
          >
            {selfServiceLeaveTypes.map((type) => (
              <option key={type} value={type}>
                {leaveTypeLabels[type]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="leave-duration">Duration</Label>
          <select
            id="leave-duration"
            name="duration"
            className={fieldClass}
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
          >
            {Object.entries(leaveDurationLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="leave-start">
            {fullDay ? "Start date" : "Leave date"}
          </Label>
          <Input
            id="leave-start"
            name="startDate"
            type="date"
            className="h-9"
            required
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>
        {fullDay && (
          <div className="space-y-2">
            <Label htmlFor="leave-end">End date</Label>
            <Input
              id="leave-end"
              name="endDate"
              type="date"
              className="h-9"
              required
              min={startDate || undefined}
              value={endDate || startDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </div>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="leave-reason">Reason</Label>
        <textarea
          id="leave-reason"
          name="reason"
          className={`${fieldClass} min-h-20 resize-y`}
          rows={3}
          required
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <Button type="submit" size="lg">
        {pending ? "Submitting…" : "Submit request"}
      </Button>
    </fieldset>
  );
}

export function LeaveRequestForm() {
  const [state, submitAction, pending] = useActionState(
    async (previous: LeaveFormState, form: FormData) => {
      const result = await applyLeaveAction(previous, form);
      return result.ok ? result : { ...result, formKey: previous.formKey };
    },
    initialState,
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Request leave</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form
          action={submitAction}
          onReset={(event) => event.preventDefault()}
          aria-busy={pending}
          className="space-y-4"
        >
          {state.error && (
            <p
              role="alert"
              className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
            >
              {state.error}
            </p>
          )}
          {state.submittedDays && (
            <p
              role="status"
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
            >
              Request submitted for {formatLeaveDays(state.submittedDays)}.
              Pending HR review.
            </p>
          )}
          <LeaveRequestFields key={state.formKey} pending={pending} />
        </form>
      </CardContent>
    </Card>
  );
}
