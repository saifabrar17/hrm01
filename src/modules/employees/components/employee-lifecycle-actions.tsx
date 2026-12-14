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
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
                <FormField label="Confirmation Date" required>
                  {(props) => (
                    <Input
                      {...props}
                      name="confirmationDate"
                      type="date"
                      required
                      defaultValue={today}
                    />
                  )}
                </FormField>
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
                <FormField label="Exit Date" required>
                  {(props) => (
                    <Input
                      {...props}
                      name="exitDate"
                      type="date"
                      required
                      defaultValue={today}
                    />
                  )}
                </FormField>
                <FormField label="Exit Reason" required>
                  {(props) => (
                    <Input
                      {...props}
                      name="exitReason"
                      required
                      placeholder="Resigned / End of contract"
                    />
                  )}
                </FormField>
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
                <FormField label="New Joining Date" required>
                  {(props) => (
                    <Input
                      {...props}
                      name="joiningDate"
                      type="date"
                      required
                      defaultValue={today}
                    />
                  )}
                </FormField>
                <FormField label="Employment Type" required>
                  {(props) => (
                    <Select
                      {...props}
                      name="employmentType"
                      defaultValue="PROBATION"
                    >
                      <option value="PROBATION">Probation</option>
                      <option value="PERMANENT">Permanent</option>
                    </Select>
                  )}
                </FormField>
                <FormField label="Department" required>
                  {(props) => (
                    <Select
                      {...props}
                      name="departmentId"
                      defaultValue={departmentId}
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label="Designation" required>
                  {(props) => (
                    <Select
                      {...props}
                      name="designationId"
                      defaultValue={designationId}
                    >
                      {designations.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label="Default Shift" required>
                  {(props) => (
                    <Select
                      {...props}
                      name="defaultShiftId"
                      defaultValue={defaultShiftId}
                    >
                      {shifts.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
                <FormField label="Manager (optional)">
                  {(props) => (
                    <Select
                      {...props}
                      name="managerId"
                      defaultValue={managerId ?? ""}
                    >
                      <option value="">None</option>
                      {managers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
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
              : "border-success bg-success-surface text-success rounded-md border px-3 py-2 text-sm"
          }
        >
          {feedback.message}
        </div>
      ) : null}
    </div>
  );
}
