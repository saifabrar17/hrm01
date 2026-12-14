"use client";

import { useActionState, useState } from "react";
import { LeaveDuration } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cancelLeaveAction, correctLeaveAction } from "@/modules/leave/actions";
import { leaveDurationLabels } from "@/modules/leave/labels";

const fieldClass =
  "border-input bg-background w-full rounded-lg border px-2.5 py-1.5 text-sm";

export function LeaveCancellationForm({
  requestId,
  version,
  withdrawal = false,
}: {
  requestId: string;
  version: string;
  withdrawal?: boolean;
}) {
  const [state, action, pending] = useActionState(cancelLeaveAction, {});
  const title = withdrawal ? "Withdraw request" : "Cancel approved leave";
  return (
    <details className="min-w-32">
      <summary className="cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
        {title}
      </summary>
      <form
        action={action}
        aria-busy={pending}
        onReset={(event) => event.preventDefault()}
        className="mt-2"
      >
        {state.error && (
          <p role="alert" className="text-destructive mb-2 text-sm">
            {state.error}
          </p>
        )}
        <fieldset disabled={pending} className="space-y-2">
          <input type="hidden" name="requestId" value={requestId} />
          <input type="hidden" name="version" value={version} />
          {!withdrawal && (
            <FormField
              label="Reason for cancellation"
              required
              className="max-w-sm"
            >
              {(props) => (
                <textarea
                  {...props}
                  name="reason"
                  rows={2}
                  required
                  maxLength={2000}
                  className={fieldClass}
                />
              )}
            </FormField>
          )}
          <Button type="submit" variant="destructive" size="sm">
            {pending
              ? "Saving…"
              : withdrawal
                ? "Confirm withdrawal"
                : "Confirm cancellation"}
          </Button>
        </fieldset>
      </form>
    </details>
  );
}

export function LeaveCorrectionForm({
  requestId,
  version,
  startDate,
  endDate,
  initialDuration,
  sickLeave,
}: {
  requestId: string;
  version: string;
  startDate: string;
  endDate: string;
  initialDuration: LeaveDuration;
  sickLeave: boolean;
}) {
  const [state, action, pending] = useActionState(correctLeaveAction, {});
  const [decision, setDecision] = useState("recalculate");
  const [duration, setDuration] = useState(initialDuration);
  const recalculate = decision === "recalculate";
  const durations =
    initialDuration === LeaveDuration.FULL_DAY
      ? Object.values(LeaveDuration)
      : [initialDuration];
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium underline-offset-4 hover:underline">
        Correct request
      </summary>
      <form
        action={action}
        aria-busy={pending}
        onReset={(event) => event.preventDefault()}
        className="mt-3"
      >
        {state.error && (
          <p role="alert" className="text-destructive mb-2 text-sm">
            {state.error}
          </p>
        )}
        <fieldset disabled={pending} className="max-w-md space-y-3">
          <input type="hidden" name="requestId" value={requestId} />
          <input type="hidden" name="version" value={version} />
          <FormField label="Correction">
            {(props) => (
              <Select
                {...props}
                name="decision"
                value={decision}
                onChange={(event) => setDecision(event.target.value)}
              >
                <option value="recalculate">
                  Recalculate dates and balance
                </option>
                <option value="cancel">Void request</option>
              </Select>
            )}
          </FormField>
          {recalculate ? (
            <>
              <FormField label="Duration">
                {(props) => (
                  <Select
                    {...props}
                    name="duration"
                    value={duration}
                    onChange={(event) =>
                      setDuration(event.target.value as LeaveDuration)
                    }
                  >
                    {durations.map((option) => (
                      <option key={option} value={option}>
                        {leaveDurationLabels[option]}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  label={
                    duration === LeaveDuration.FULL_DAY ? "Start date" : "Date"
                  }
                  required
                >
                  {(props) => (
                    <Input
                      {...props}
                      name="startDate"
                      type="date"
                      defaultValue={startDate}
                      min={startDate}
                      max={endDate}
                      required
                    />
                  )}
                </FormField>
                {duration === LeaveDuration.FULL_DAY && (
                  <FormField label="End date" required>
                    {(props) => (
                      <Input
                        {...props}
                        name="endDate"
                        type="date"
                        defaultValue={endDate}
                        min={startDate}
                        max={endDate}
                        required
                      />
                    )}
                  </FormField>
                )}
              </div>
              {sickLeave && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="proofReviewed"
                    className="mt-1"
                  />
                  I reviewed the Sick Leave proof offline for the revised
                  request.
                </label>
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              Voiding releases all slots and reconciles the balance and
              attendance.
            </p>
          )}
          <FormField label="Reason for correction" required>
            {(props) => (
              <textarea
                {...props}
                name="reason"
                rows={2}
                required
                maxLength={2000}
                className={fieldClass}
              />
            )}
          </FormField>
          <Button
            type="submit"
            size="sm"
            variant={recalculate ? "default" : "destructive"}
          >
            {pending
              ? "Saving…"
              : recalculate
                ? "Save correction"
                : "Confirm void"}
          </Button>
        </fieldset>
      </form>
    </details>
  );
}
