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
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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

          <FormField label="First Name" required>
            {(props) => (
              <Input
                {...props}
                name="firstName"
                required
                defaultValue={employee.firstName}
              />
            )}
          </FormField>

          <FormField label="Last Name" required>
            {(props) => (
              <Input
                {...props}
                name="lastName"
                required
                defaultValue={employee.lastName}
              />
            )}
          </FormField>

          <FormField label="Work Email" required>
            {(props) => (
              <Input
                {...props}
                name="workEmail"
                type="email"
                required
                defaultValue={employee.workEmail}
              />
            )}
          </FormField>

          <FormField label="Department" required>
            {(props) => (
              <Select
                {...props}
                name="departmentId"
                required
                defaultValue={employee.departmentId}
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
                required
                defaultValue={employee.designationId}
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
                required
                defaultValue={employee.defaultShiftId}
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <FormField label="Reporting Manager">
            {(props) => (
              <Select
                {...props}
                name="managerId"
                defaultValue={employee.managerId ?? ""}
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

          <FormField
            label={`Base Salary (${employee.currency})${lockSalaryAndRole ? " — restricted" : ""}`}
            required
          >
            {(props) => (
              <Input
                {...props}
                name={lockSalaryAndRole ? undefined : "baseSalary"}
                type="number"
                step="0.01"
                min="0"
                required
                disabled={lockSalaryAndRole}
                defaultValue={employee.baseSalary}
              />
            )}
          </FormField>

          {employee.userRole ? (
            <FormField
              label={`User Role${lockSalaryAndRole ? " — restricted" : ""}`}
            >
              {(props) => (
                <Select
                  {...props}
                  name={lockSalaryAndRole ? undefined : "userRole"}
                  disabled={lockSalaryAndRole}
                  defaultValue={employee.userRole!}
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
                </Select>
              )}
            </FormField>
          ) : null}

          <FormField label="NID">
            {(props) => (
              <Input {...props} name="nid" defaultValue={employee.nid ?? ""} />
            )}
          </FormField>

          <FormField label="Personal Phone">
            {(props) => (
              <Input
                {...props}
                name="personalPhone"
                defaultValue={employee.personalPhone ?? ""}
              />
            )}
          </FormField>

          <FormField label="Personal Email">
            {(props) => (
              <Input
                {...props}
                name="personalEmail"
                defaultValue={employee.personalEmail ?? ""}
              />
            )}
          </FormField>

          <FormField label="Home Address" className="sm:col-span-2">
            {(props) => (
              <Input
                {...props}
                name="homeAddress"
                defaultValue={employee.homeAddress ?? ""}
              />
            )}
          </FormField>

          <FormField label="Emergency Contact Name">
            {(props) => (
              <Input
                {...props}
                name="emergencyContactName"
                defaultValue={employee.emergencyContactName ?? ""}
              />
            )}
          </FormField>

          <FormField label="Emergency Contact Phone">
            {(props) => (
              <Input
                {...props}
                name="emergencyContactPhone"
                defaultValue={employee.emergencyContactPhone ?? ""}
              />
            )}
          </FormField>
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
