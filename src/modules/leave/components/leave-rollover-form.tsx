"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { runLeaveRolloverAction } from "@/modules/leave/rollover-action";

export function LeaveRolloverForm({
  year,
  version,
}: {
  year: number;
  version: string;
}) {
  const [state, action, pending] = useActionState(runLeaveRolloverAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="year" value={year} />
      <input type="hidden" name="version" value={version} />
      {state.error && (
        <p className="text-destructive text-sm" role="alert">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Running rollover…" : `Run ${year} rollover`}
      </Button>
    </form>
  );
}
