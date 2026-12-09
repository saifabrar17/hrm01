"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AttendanceStatus } from "@prisma/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  finalizeAttendanceAction,
  overrideAttendanceAction,
} from "@/modules/attendance/actions";

export interface CompanyEmployeeOption {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
}

export interface OverridePrefill {
  employeeId: string;
  attendanceDate: string;
  status: AttendanceStatus;
  checkInLocal: string;
  checkOutLocal: string;
}

const ATTENDANCE_STATUSES = Object.values(AttendanceStatus);

function toDhakaIsoWithOffset(localDateTime: string): string {
  const trimmed = localDateTime.trim();
  if (!trimmed) return "";
  return `${trimmed}:00+06:00`;
}

export function FinalizeAttendanceControl({
  defaultDate,
}: {
  defaultDate: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<"single" | "range">("single");
  const [singleDate, setSingleDate] = useState(defaultDate);
  const [fromDate, setFromDate] = useState(defaultDate);
  const [toDate, setToDate] = useState(defaultDate);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  function handleConfirmFinalize() {
    setError(null);
    setResultMsg(null);
    const fd = new FormData();
    if (mode === "single") {
      fd.set("date", singleDate);
    } else {
      fd.set("fromDate", fromDate);
      fd.set("toDate", toDate);
    }

    startTransition(async () => {
      const res = await finalizeAttendanceAction(fd);
      setConfirmOpen(false);
      if (!res.ok) {
        setError(res.error ?? "Unable to finalize attendance.");
        return;
      }
      setResultMsg(
        `Finalized successfully: ${res.createdCount ?? 0} record(s) created.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-2 rounded-md border p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold">Finalize Missing Days</h2>
          <p className="text-muted-foreground text-xs">
            Idempotently generates ABSENT / WEEKEND / HOLIDAY rows for completed
            past days.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="flex items-center gap-1 rounded-md border p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode("single")}
              className={`rounded px-2 py-1 ${
                mode === "single"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Single Day
            </button>
            <button
              type="button"
              onClick={() => setMode("range")}
              className={`rounded px-2 py-1 ${
                mode === "range"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Catch-up Range
            </button>
          </div>

          {mode === "single" ? (
            <div>
              <Label htmlFor="finalize-date" className="text-xs">
                Date
              </Label>
              <Input
                id="finalize-date"
                type="date"
                value={singleDate}
                onChange={(e) => setSingleDate(e.target.value)}
                className="w-40"
              />
            </div>
          ) : (
            <>
              <div>
                <Label htmlFor="finalize-from" className="text-xs">
                  From
                </Label>
                <Input
                  id="finalize-from"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-40"
                />
              </div>
              <div>
                <Label htmlFor="finalize-to" className="text-xs">
                  To
                </Label>
                <Input
                  id="finalize-to"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-40"
                />
              </div>
            </>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null);
              setResultMsg(null);
              setConfirmOpen(true);
            }}
            disabled={isPending}
          >
            Finalize missing days
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {error}
        </div>
      ) : null}
      {resultMsg ? (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
        >
          {resultMsg}
        </div>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Finalize Attendance</DialogTitle>
            <DialogDescription>
              {mode === "single"
                ? `Finalize missing attendance records for ${singleDate} (Asia/Dhaka)?`
                : `Finalize missing attendance records from ${fromDate} to ${toDate} (Asia/Dhaka)?`}
            </DialogDescription>
          </DialogHeader>
          <p className="text-muted-foreground text-sm">
            Existing punched or overridden records will not be modified.
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmFinalize}
              disabled={isPending}
            >
              {isPending ? "Finalizing..." : "Confirm Finalize"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function OverrideAttendanceButton({
  employees,
  prefill,
  label = "Manual Override",
  variant = "default",
  size = "default",
}: {
  employees: CompanyEmployeeOption[];
  prefill?: OverridePrefill;
  label?: string;
  variant?: "default" | "outline" | "secondary";
  size?: "default" | "sm";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [employeeId, setEmployeeId] = useState(
    prefill?.employeeId ?? employees[0]?.id ?? "",
  );
  const [attendanceDate, setAttendanceDate] = useState(
    prefill?.attendanceDate ?? "",
  );
  const [status, setStatus] = useState<AttendanceStatus>(
    prefill?.status ?? AttendanceStatus.PRESENT,
  );
  const [checkInLocal, setCheckInLocal] = useState(prefill?.checkInLocal ?? "");
  const [checkOutLocal, setCheckOutLocal] = useState(
    prefill?.checkOutLocal ?? "",
  );
  const [overrideReason, setOverrideReason] = useState("");

  function handleOpen() {
    setError(null);
    if (prefill) {
      setEmployeeId(prefill.employeeId);
      setAttendanceDate(prefill.attendanceDate);
      setStatus(prefill.status);
      setCheckInLocal(prefill.checkInLocal);
      setCheckOutLocal(prefill.checkOutLocal);
    }
    setOverrideReason("");
    setOpen(true);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const fd = new FormData();
    fd.set("employeeId", employeeId);
    fd.set("attendanceDate", attendanceDate);
    fd.set("status", status);
    fd.set("checkInAt", toDhakaIsoWithOffset(checkInLocal));
    fd.set("checkOutAt", toDhakaIsoWithOffset(checkOutLocal));
    fd.set("overrideReason", overrideReason);

    startTransition(async () => {
      const res = await overrideAttendanceAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Unable to save override.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={handleOpen}>
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manual Attendance Override</DialogTitle>
            <DialogDescription>
              All timestamps are interpreted in Asia/Dhaka (UTC+6). A reason of
              at least 10 characters is required.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? (
              <div
                role="alert"
                className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
              >
                {error}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="override-employee">Employee</Label>
              <select
                id="override-employee"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                disabled={Boolean(prefill)}
                className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
              >
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {emp.firstName} {emp.lastName}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="override-date">Attendance Date</Label>
                <Input
                  id="override-date"
                  type="date"
                  value={attendanceDate}
                  onChange={(e) => setAttendanceDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="override-status">Status</Label>
                <select
                  id="override-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as AttendanceStatus)
                  }
                  className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                >
                  {ATTENDANCE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="override-checkin">Check In (Asia/Dhaka)</Label>
                <Input
                  id="override-checkin"
                  type="datetime-local"
                  value={checkInLocal}
                  onChange={(e) => setCheckInLocal(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="override-checkout">
                  Check Out (Asia/Dhaka)
                </Label>
                <Input
                  id="override-checkout"
                  type="datetime-local"
                  value={checkOutLocal}
                  onChange={(e) => setCheckOutLocal(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="override-reason">Override Reason</Label>
              <Input
                id="override-reason"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Minimum 10 characters explaining the correction"
                required
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Saving..." : "Save Override"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
