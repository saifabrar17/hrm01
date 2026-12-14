"use client";

import { LeaveDuration, LeaveType } from "@prisma/client";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
        <FormField label="Leave type" required>
          {(props) => (
            <Select
              {...props}
              name="leaveType"
              value={leaveType}
              onChange={(event) => setLeaveType(event.target.value)}
            >
              {selfServiceLeaveTypes.map((type) => (
                <option key={type} value={type}>
                  {leaveTypeLabels[type]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label="Duration" required>
          {(props) => (
            <Select
              {...props}
              name="duration"
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
            >
              {Object.entries(leaveDurationLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        <FormField label={fullDay ? "Start date" : "Leave date"} required>
          {(props) => (
            <Input
              {...props}
              name="startDate"
              type="date"
              className="h-9"
              required
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          )}
        </FormField>
        {fullDay && (
          <FormField label="End date" required>
            {(props) => (
              <Input
                {...props}
                name="endDate"
                type="date"
                className="h-9"
                required
                min={startDate || undefined}
                value={endDate || startDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            )}
          </FormField>
        )}
      </div>
      <FormField label="Reason" required>
        {(props) => (
          <textarea
            {...props}
            name="reason"
            className={`${fieldClass} min-h-20 resize-y`}
            rows={3}
            required
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </FormField>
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
              className="border-success bg-success-surface text-success rounded-md border px-3 py-2 text-sm"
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
