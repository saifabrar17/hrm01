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
import { createEmployeeAction } from "@/modules/employees/actions";

export interface SelectOption {
  id: string;
  label: string;
}

export function EmployeeCreateForm({
  departments,
  designations,
  shifts,
  managers,
  actorRole,
}: {
  departments: SelectOption[];
  designations: SelectOption[];
  shifts: SelectOption[];
  managers: SelectOption[];
  actorRole: Role;
}) {
  const router = useRouter();
  const [createLogin, setCreateLogin] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const canGrantAdminRoles = actorRole === Role.SUPER_ADMIN;

  function handleSubmit(formData: FormData) {
    setError(null);
    formData.set("createLogin", createLogin ? "true" : "false");
    startTransition(async () => {
      const res = await createEmployeeAction(formData);
      if (!res.ok || !res.id) {
        setError(res.error ?? "Failed to create employee.");
        return;
      }
      router.push(`/employees/${res.id}`);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New Employee</CardTitle>
        <CardDescription>
          Creates employee record, initial employment history, and optional
          one-time password setup link.
        </CardDescription>
      </CardHeader>
      <form action={handleSubmit}>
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
            {(props) => <Input {...props} name="firstName" required />}
          </FormField>

          <FormField label="Last Name" required>
            {(props) => <Input {...props} name="lastName" required />}
          </FormField>

          <FormField label="Work Email" required>
            {(props) => (
              <Input
                {...props}
                name="workEmail"
                type="email"
                required
                placeholder="name@company.com.bd"
              />
            )}
          </FormField>

          <FormField label="Joining Date" required>
            {(props) => (
              <Input
                {...props}
                name="currentJoiningDate"
                type="date"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
              />
            )}
          </FormField>

          <FormField label="Department" required>
            {(props) => (
              <Select {...props} name="departmentId" required>
                <option value="">Select department</option>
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
              <Select {...props} name="designationId" required>
                <option value="">Select designation</option>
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
                defaultValue={shifts[0]?.id ?? ""}
              >
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <FormField label="Reporting Manager (optional)">
            {(props) => (
              <Select {...props} name="managerId" defaultValue="">
                <option value="">None</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>

          <FormField label="Employment Type" required>
            {(props) => (
              <Select {...props} name="employmentType" defaultValue="PROBATION">
                <option value="PROBATION">Probation</option>
                <option value="PERMANENT">Permanent</option>
              </Select>
            )}
          </FormField>

          <FormField label="Base Salary (BDT)" required>
            {(props) => (
              <Input
                {...props}
                name="baseSalary"
                type="number"
                step="0.01"
                min="0"
                required
              />
            )}
          </FormField>

          <FormField label="NID (optional)">
            {(props) => <Input {...props} name="nid" />}
          </FormField>

          <FormField label="Personal Phone (optional)">
            {(props) => <Input {...props} name="personalPhone" />}
          </FormField>

          <FormField label="Home Address (optional)" className="sm:col-span-2">
            {(props) => <Input {...props} name="homeAddress" />}
          </FormField>

          <FormField label="Emergency Contact Name (optional)">
            {(props) => <Input {...props} name="emergencyContactName" />}
          </FormField>

          <FormField label="Emergency Contact Phone (optional)">
            {(props) => <Input {...props} name="emergencyContactPhone" />}
          </FormField>

          <div className="space-y-3 rounded-md border p-3 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={createLogin}
                onChange={(e) => setCreateLogin(e.target.checked)}
              />
              Create user login and send 24-hour password setup link
            </label>

            {createLogin ? (
              <FormField label="User Role" className="sm:w-64">
                {(props) => (
                  <Select {...props} name="userRole" defaultValue="EMPLOYEE">
                    <option value="EMPLOYEE">Employee</option>
                    <option value="MANAGER">Manager</option>
                    {canGrantAdminRoles ? (
                      <>
                        <option value="HR_ADMIN">HR Admin</option>
                        <option value="SUPER_ADMIN">Super Admin</option>
                      </>
                    ) : null}
                  </Select>
                )}
              </FormField>
            ) : null}
          </div>
        </CardContent>

        <CardFooter className="flex justify-end gap-3 pt-4">
          <Link
            href="/employees"
            className="hover:bg-muted rounded-md border px-4 py-2 text-sm"
          >
            Cancel
          </Link>
          <Button type="submit" disabled={isPending}>
            {isPending ? "Creating..." : "Create Employee"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
