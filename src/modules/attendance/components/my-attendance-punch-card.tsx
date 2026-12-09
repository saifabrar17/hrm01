"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AttendanceStatus } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { checkInAction, checkOutAction } from "@/modules/attendance/actions";
import type { PunchCardUiState } from "@/modules/attendance/punch-state";

export interface PunchCardRecordView {
  id: string;
  attendanceDateLabel: string;
  status: AttendanceStatus;
  checkInLabel: string | null;
  checkOutLabel: string | null;
  lateMinutes: number;
  workedMinutes: number;
  isOverridden: boolean;
  overrideReason: string | null;
}

interface MyAttendancePunchCardProps {
  punchState: PunchCardUiState;
  todayDateLabel: string;
  shift?: {
    name: string;
    code: string;
    startTime: string;
    endTime: string;
    graceMinutes: number;
  };
  openRecord: PunchCardRecordView | null;
  todayRecord: PunchCardRecordView | null;
}

function formatWorked(minutes: number): string {
  if (minutes <= 0) return "0m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function MyAttendancePunchCard({
  punchState,
  todayDateLabel,
  shift,
  openRecord,
  todayRecord,
}: MyAttendancePunchCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  if (punchState.kind === "NO_EMPLOYEE") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Today&apos;s Attendance ({todayDateLabel})</CardTitle>
          <CardDescription>Web Check-In / Check-Out</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-sm">
            Your account is not linked to an employee profile, so web check-in
            is unavailable.
          </p>
        </CardContent>
      </Card>
    );
  }

  const activeRecord = openRecord ?? todayRecord;

  function handleCheckIn() {
    setError(null);
    setToast(null);
    startTransition(async () => {
      const res = await checkInAction();
      if (!res.ok) {
        setError(res.error ?? "Unable to check in.");
        return;
      }
      setToast("Checked in successfully.");
      router.refresh();
    });
  }

  function handleCheckOut() {
    setError(null);
    setToast(null);
    startTransition(async () => {
      const res = await checkOutAction();
      if (!res.ok) {
        setError(res.error ?? "Unable to check out.");
        return;
      }
      setToast("Checked out successfully.");
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Today&apos;s Attendance ({todayDateLabel})</CardTitle>
          {shift ? (
            <CardDescription>
              Shift: {shift.name} ({shift.startTime} – {shift.endTime}{" "}
              Asia/Dhaka, {shift.graceMinutes}m grace)
            </CardDescription>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {punchState.kind === "CAN_CHECK_OUT" ? (
            <Button
              type="button"
              onClick={handleCheckOut}
              disabled={isPending}
              variant="secondary"
            >
              {isPending ? "Checking out..." : "Check Out"}
            </Button>
          ) : punchState.kind === "COMPLETED" ? (
            <Badge variant="outline">Shift Completed</Badge>
          ) : punchState.kind === "CHECK_IN_OPENS_AT" ? (
            <Badge variant="secondary">
              Check-in opens at {punchState.opensAtLabel}
            </Badge>
          ) : punchState.kind === "WEEKEND" ? (
            <Badge variant="outline">WEEKEND</Badge>
          ) : punchState.kind === "HOLIDAY" ? (
            <Badge variant="outline">HOLIDAY</Badge>
          ) : (
            <Button type="button" onClick={handleCheckIn} disabled={isPending}>
              {isPending ? "Checking in..." : "Check In"}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            {error}
          </div>
        ) : null}
        {toast ? (
          <div
            role="status"
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
          >
            {toast}
          </div>
        ) : null}

        {activeRecord ? (
          <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5">
            <div>
              <p className="text-muted-foreground text-xs">Status</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge>{activeRecord.status}</Badge>
                {activeRecord.isOverridden ? (
                  <Badge variant="secondary">Overridden</Badge>
                ) : null}
              </div>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Shift Date</p>
              <p className="mt-1 font-medium">
                {activeRecord.attendanceDateLabel}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Check In</p>
              <p className="mt-1 font-medium">
                {activeRecord.checkInLabel ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Check Out</p>
              <p className="mt-1 font-medium">
                {activeRecord.checkOutLabel ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Late / Worked</p>
              <p className="mt-1 font-medium">
                {activeRecord.lateMinutes > 0
                  ? `${activeRecord.lateMinutes}m late`
                  : "On time"}{" "}
                · {formatWorked(activeRecord.workedMinutes)}
              </p>
            </div>
          </div>
        ) : punchState.kind === "WEEKEND" ? (
          <p className="text-muted-foreground text-sm">
            Today is a scheduled weekly off-day.
          </p>
        ) : punchState.kind === "HOLIDAY" ? (
          <p className="text-muted-foreground text-sm">
            Today is a public holiday.
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            No punch recorded yet for today&apos;s shift.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
