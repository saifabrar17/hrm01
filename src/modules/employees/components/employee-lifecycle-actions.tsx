"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { EmployeeStatus, EmploymentType, Role } from "@prisma/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  confirmEmployeeAction,
  deactivateEmployeeAction,
  reactivateEmployeeAction,
  resendEmployeeSetupLinkAction,
} from "@/modules/employees/actions";
import type { SelectOption } from "@/modules/employees/components/employee-create-form";

export function EmployeeLifecycleActions({
  employeeId,
  status,
  employmentType,
  departmentId,
  designationId,
  defaultShiftId,
  managerId,
  hasUserLogin,
  userRole,
  actorRole,
  canWrite,
  canResetPassword,
  departments,
  designations,
  shifts,
  managers,
}: {
  employeeId: string;
  status: EmployeeStatus;
  employmentType: EmploymentType;
  departmentId: string;
  designationId: string;
  defaultShiftId: string;
  managerId: string | null;
  hasUserLogin: boolean;
  userRole: Role | null;
  actorRole: Role;
  canWrite: boolean;
  canResetPassword: boolean;
  departments: SelectOption[];
  designations: SelectOption[];
  shifts: SelectOption[];
  managers: SelectOption[];
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    message: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const canResend =
    canResetPassword &&
    status === EmployeeStatus.ACTIVE &&
    hasUserLogin &&
    userRole !== null &&
    (actorRole === Role.SUPER_ADMIN ||
      (actorRole === Role.HR_ADMIN &&
        (userRole === Role.EMPLOYEE || userRole === Role.MANAGER)));

  const today = new Date().toISOString().slice(0, 10);

  function handleConfirm(formData: FormData) {
    setFeedback(null);
    startTransition(async () => {
      const res = await confirmEmployeeAction(formData);
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: res.error ?? "Failed to confirm employee.",
        });
        return;
      }
      setConfirmOpen(false);
      setFeedback({ type: "success", message: "Employee confirmed." });
    });
  }

  function handleDeactivate(formData: FormData) {
    setFeedback(null);
    startTransition(async () => {
      const res = await deactivateEmployeeAction(formData);
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: res.error ?? "Failed to deactivate employee.",
        });
        return;
      }
      setDeactivateOpen(false);
      setFeedback({ type: "success", message: "Employee deactivated." });
    });
  }

  function handleReactivate(formData: FormData) {
    setFeedback(null);
    startTransition(async () => {
      const res = await reactivateEmployeeAction(formData);
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: res.error ?? "Failed to reactivate employee.",
        });
        return;
      }
      setReactivateOpen(false);
      setFeedback({
        type: "success",
        message: "Employee reactivated and setup link sent.",
      });
    });
  }

  function handleResendSetupLink() {
    setFeedback(null);
    startTransition(async () => {
      const res = await resendEmployeeSetupLinkAction(employeeId);
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: res.error ?? "Failed to send reset link.",
        });
        return;
      }
      setFeedback({
        type: "success",
        message: "Password setup/reset link sent.",
      });
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canWrite ? (
          <Link
            href={`/employees/${employeeId}/edit`}
            className="hover:bg-muted inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium"
          >
            Edit Profile
          </Link>
        ) : null}

        {canWrite &&
        status === EmployeeStatus.ACTIVE &&
        employmentType === EmploymentType.PROBATION ? (
          <Dialog
            open={confirmOpen}
            onOpenChange={(open) => {
              setFeedback(null);
              setConfirmOpen(open);
            }}
          >
            <DialogTrigger render={<Button variant="outline" size="sm" />}>
              Confirm Employee
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Confirm Employee</DialogTitle>
                <DialogDescription>
                  Transition employee from Probation to Permanent.
                </DialogDescription>
              </DialogHeader>
              <form action={handleConfirm} className="space-y-4">
                <input type="hidden" name="employeeId" value={employeeId} />
                {feedback?.type === "error" ? (
                  <p role="alert" className="text-destructive text-sm">
                    {feedback.message}
                  </p>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="confirm-date">Confirmation Date</Label>
                  <Input
                    id="confirm-date"
                    name="confirmationDate"
                    type="date"
                    required
                    defaultValue={today}
                  />
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>
                    {isPending ? "Confirming..." : "Confirm"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}

        {canResend ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={handleResendSetupLink}
          >
            Resend Setup Link
          </Button>
        ) : null}

        {canWrite && status === EmployeeStatus.ACTIVE ? (
          <Dialog
            open={deactivateOpen}
            onOpenChange={(open) => {
              setFeedback(null);
              setDeactivateOpen(open);
            }}
          >
            <DialogTrigger render={<Button variant="destructive" size="sm" />}>
              Deactivate
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Deactivate Employee</DialogTitle>
                <DialogDescription>
                  Marks employee Inactive, closes employment history, and
                  revokes active login sessions.
                </DialogDescription>
              </DialogHeader>
              <form action={handleDeactivate} className="space-y-4">
                <input type="hidden" name="employeeId" value={employeeId} />
                {feedback?.type === "error" ? (
                  <p role="alert" className="text-destructive text-sm">
                    {feedback.message}
                  </p>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="exitDate">Exit Date</Label>
                  <Input
                    id="exitDate"
                    name="exitDate"
                    type="date"
                    required
                    defaultValue={today}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="exitReason">Exit Reason</Label>
                  <Input
                    id="exitReason"
                    name="exitReason"
                    required
                    placeholder="Resigned / End of contract"
                  />
                </div>
                <DialogFooter>
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={isPending}
                  >
                    {isPending ? "Deactivating..." : "Deactivate"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}

        {canWrite && status === EmployeeStatus.INACTIVE ? (
          <Dialog
            open={reactivateOpen}
            onOpenChange={(open) => {
              setFeedback(null);
              setReactivateOpen(open);
            }}
          >
            <DialogTrigger render={<Button size="sm" />}>
              Reactivate / Rehire
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Reactivate Employee</DialogTitle>
                <DialogDescription>
                  Creates a new tenure record and sends a fresh password setup
                  link if login exists.
                </DialogDescription>
              </DialogHeader>
              <form action={handleReactivate} className="space-y-4">
                <input type="hidden" name="employeeId" value={employeeId} />
                {feedback?.type === "error" ? (
                  <p role="alert" className="text-destructive text-sm">
                    {feedback.message}
                  </p>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="rehire-date">New Joining Date</Label>
                  <Input
                    id="rehire-date"
                    name="joiningDate"
                    type="date"
                    required
                    defaultValue={today}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rehire-type">Employment Type</Label>
                  <select
                    id="rehire-type"
                    name="employmentType"
                    defaultValue="PROBATION"
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    <option value="PROBATION">Probation</option>
                    <option value="PERMANENT">Permanent</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rehire-dept">Department</Label>
                  <select
                    id="rehire-dept"
                    name="departmentId"
                    defaultValue={departmentId}
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rehire-desig">Designation</Label>
                  <select
                    id="rehire-desig"
                    name="designationId"
                    defaultValue={designationId}
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    {designations.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rehire-shift">Default Shift</Label>
                  <select
                    id="rehire-shift"
                    name="defaultShiftId"
                    defaultValue={defaultShiftId}
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    {shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="rehire-manager">Manager (optional)</Label>
                  <select
                    id="rehire-manager"
                    name="managerId"
                    defaultValue={managerId ?? ""}
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    <option value="">None</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>
                    {isPending ? "Reactivating..." : "Reactivate"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      {feedback && !confirmOpen && !deactivateOpen && !reactivateOpen ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={
            feedback.type === "error"
              ? "border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
              : "rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
          }
        >
          {feedback.message}
        </div>
      ) : null}
    </div>
  );
}
