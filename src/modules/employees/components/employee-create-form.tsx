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

          <div className="space-y-2">
            <Label htmlFor="firstName">First Name</Label>
            <Input id="firstName" name="firstName" required />
          </div>

          <div className="space-y-2">
            <Label htmlFor="lastName">Last Name</Label>
            <Input id="lastName" name="lastName" required />
          </div>

          <div className="space-y-2">
            <Label htmlFor="workEmail">Work Email</Label>
            <Input
              id="workEmail"
              name="workEmail"
              type="email"
              required
              placeholder="name@company.com.bd"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="currentJoiningDate">Joining Date</Label>
            <Input
              id="currentJoiningDate"
              name="currentJoiningDate"
              type="date"
              required
              defaultValue={new Date().toISOString().slice(0, 10)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="departmentId">Department</Label>
            <select
              id="departmentId"
              name="departmentId"
              required
              className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
            >
              <option value="">Select department</option>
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
              className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
            >
              <option value="">Select designation</option>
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
              defaultValue={shifts[0]?.id ?? ""}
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
            <Label htmlFor="managerId">Reporting Manager (optional)</Label>
            <select
              id="managerId"
              name="managerId"
              defaultValue=""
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
            <Label htmlFor="employmentType">Employment Type</Label>
            <select
              id="employmentType"
              name="employmentType"
              defaultValue="PROBATION"
              className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
            >
              <option value="PROBATION">Probation</option>
              <option value="PERMANENT">Permanent</option>
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="baseSalary">Base Salary (BDT)</Label>
            <Input
              id="baseSalary"
              name="baseSalary"
              type="number"
              step="0.01"
              min="0"
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="nid">NID (optional)</Label>
            <Input id="nid" name="nid" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="personalPhone">Personal Phone (optional)</Label>
            <Input id="personalPhone" name="personalPhone" />
          </div>

          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="homeAddress">Home Address (optional)</Label>
            <Input id="homeAddress" name="homeAddress" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="emergencyContactName">
              Emergency Contact Name (optional)
            </Label>
            <Input id="emergencyContactName" name="emergencyContactName" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="emergencyContactPhone">
              Emergency Contact Phone (optional)
            </Label>
            <Input id="emergencyContactPhone" name="emergencyContactPhone" />
          </div>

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
              <div className="space-y-1">
                <Label htmlFor="userRole">User Role</Label>
                <select
                  id="userRole"
                  name="userRole"
                  defaultValue="EMPLOYEE"
                  className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm sm:w-64"
                >
                  <option value="EMPLOYEE">Employee</option>
                  <option value="MANAGER">Manager</option>
                  {canGrantAdminRoles ? (
                    <>
                      <option value="HR_ADMIN">HR Admin</option>
                      <option value="SUPER_ADMIN">Super Admin</option>
                    </>
                  ) : null}
                </select>
              </div>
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
