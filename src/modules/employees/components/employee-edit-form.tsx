"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Role } from "@prisma/client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateEmployeeAction } from "@/modules/employees/actions";
import type { SelectOption } from "@/modules/employees/components/employee-create-form";

export interface EditableEmployeeData {
  id: string;
  updatedAtIso: string;
  firstName: string;
  lastName: string;
  workEmail: string;
  departmentId: string;
  designationId: string;
  defaultShiftId: string;
  managerId: string | null;
  baseSalary: string;
  currency: string;
  userRole: Role | null;
  nid: string | null;
  personalPhone: string | null;
  personalEmail: string | null;
  homeAddress: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
}

export function EmployeeEditForm({
  employee,
  departments,
  designations,
  shifts,
  managers,
  actorRole,
  isSelf,
}: {
  employee: EditableEmployeeData;
  departments: SelectOption[];
  designations: SelectOption[];
  shifts: SelectOption[];
  managers: SelectOption[];
  actorRole: Role;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const targetIsAdmin =
    employee.userRole === Role.HR_ADMIN ||
    employee.userRole === Role.SUPER_ADMIN;
  const lockSalaryAndRole =
    isSelf || (actorRole === Role.HR_ADMIN && targetIsAdmin);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const res = await updateEmployeeAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Failed to update employee.");
        return;
      }
      router.push(`/employees/${employee.id}`);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Edit Employee</CardTitle>
        <CardDescription>
          Optimistic concurrency enabled. Changes to PII are redacted in audit
          logs; salary changes record before/after values.
        </CardDescription>
      </CardHeader>
      <form action={handleSubmit}>
        <input type="hidden" name="id" value={employee.id} />
        <input type="hidden" name="updatedAt" value={employee.updatedAtIso} />
        <input type="hidden" name="currency" value={employee.currency} />
        {lockSalaryAndRole ? (
          <input type="hidden" name="baseSalary" value={employee.baseSalary} />
        ) : null}

        <CardContent className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <div
              role="alert"
              className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm sm:col-span-2"
            >
              {error}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="firstName">First Name</Label>
            <Input
              id="firstName"
              name="firstName"
              required
              defaultValue={employee.firstName}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="lastName">Last Name</Label>
            <Input
              id="lastName"
              name="lastName"
              required
              defaultValue={employee.lastName}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="workEmail">Work Email</Label>
            <Input
              id="workEmail"
              name="workEmail"
              type="email"
              required
              defaultValue={employee.workEmail}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="departmentId">Department</Label>
            <select
              id="departmentId"
              name="departmentId"
              required
              defaultValue={employee.departmentId}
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
            <Label htmlFor="designationId">Designation</Label>
            <select
              id="designationId"
              name="designationId"
              required
              defaultValue={employee.designationId}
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
            <Label htmlFor="defaultShiftId">Default Shift</Label>
            <select
              id="defaultShiftId"
              name="defaultShiftId"
              required
              defaultValue={employee.defaultShiftId}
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
            <Label htmlFor="managerId">Reporting Manager</Label>
            <select
              id="managerId"
              name="managerId"
              defaultValue={employee.managerId ?? ""}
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

          <div className="space-y-2">
            <Label htmlFor="baseSalary">
              Base Salary ({employee.currency})
              {lockSalaryAndRole ? " — restricted" : ""}
            </Label>
            <Input
              id="baseSalary"
              name={lockSalaryAndRole ? undefined : "baseSalary"}
              type="number"
              step="0.01"
              min="0"
              required
              disabled={lockSalaryAndRole}
              defaultValue={employee.baseSalary}
            />
          </div>

          {employee.userRole ? (
            <div className="space-y-2">
              <Label htmlFor="userRole">
                User Role{lockSalaryAndRole ? " — restricted" : ""}
              </Label>
              <select
                id="userRole"
                name={lockSalaryAndRole ? undefined : "userRole"}
                disabled={lockSalaryAndRole}
                defaultValue={employee.userRole}
                className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
              >
                <option value="EMPLOYEE">Employee</option>
                <option value="MANAGER">Manager</option>
                {actorRole === Role.SUPER_ADMIN ||
                employee.userRole === Role.HR_ADMIN ? (
                  <option value="HR_ADMIN">HR Admin</option>
                ) : null}
                {actorRole === Role.SUPER_ADMIN ||
                employee.userRole === Role.SUPER_ADMIN ? (
                  <option value="SUPER_ADMIN">Super Admin</option>
                ) : null}
              </select>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="nid">NID</Label>
            <Input id="nid" name="nid" defaultValue={employee.nid ?? ""} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="personalPhone">Personal Phone</Label>
            <Input
              id="personalPhone"
              name="personalPhone"
              defaultValue={employee.personalPhone ?? ""}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="personalEmail">Personal Email</Label>
            <Input
              id="personalEmail"
              name="personalEmail"
              defaultValue={employee.personalEmail ?? ""}
            />
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="homeAddress">Home Address</Label>
            <Input
              id="homeAddress"
              name="homeAddress"
              defaultValue={employee.homeAddress ?? ""}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="emergencyContactName">Emergency Contact Name</Label>
            <Input
              id="emergencyContactName"
              name="emergencyContactName"
              defaultValue={employee.emergencyContactName ?? ""}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="emergencyContactPhone">
              Emergency Contact Phone
            </Label>
            <Input
              id="emergencyContactPhone"
              name="emergencyContactPhone"
              defaultValue={employee.emergencyContactPhone ?? ""}
            />
          </div>
        </CardContent>

        <CardFooter className="flex justify-end gap-3 pt-4">
          <Link
            href={`/employees/${employee.id}`}
            className="hover:bg-muted rounded-md border px-4 py-2 text-sm"
          >
            Cancel
          </Link>
          <Button type="submit" disabled={isPending}>
            {isPending ? "Saving..." : "Save Changes"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
