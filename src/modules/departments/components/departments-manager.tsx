"use client";

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  createDepartmentAction,
  setDepartmentArchiveAction,
  updateDepartmentAction,
} from "@/modules/departments/actions";

export interface DepartmentRow {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  headEmployeeId: string | null;
  headEmployee: {
    id: string;
    employeeCode: string;
    firstName: string;
    lastName: string;
  } | null;
  activeEmployeeCount: number;
}

export interface EligibleHeadOption {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
}

export function DepartmentsManager({
  departments,
  eligibleHeads,
  canWrite,
}: {
  departments: DepartmentRow[];
  eligibleHeads: EligibleHeadOption[];
  canWrite: boolean;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const visibleDepartments = showArchived
    ? departments
    : departments.filter((d) => d.isActive);

  function handleCreate(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const res = await createDepartmentAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Failed to create department.");
        return;
      }
      setCreateOpen(false);
    });
  }

  function handleUpdate(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const res = await updateDepartmentAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Failed to update department.");
        return;
      }
      setEditing(null);
    });
  }

  function handleArchiveToggle(dept: DepartmentRow) {
    setError(null);
    startTransition(async () => {
      const res = await setDepartmentArchiveAction(dept.id, !dept.isActive);
      if (!res.ok) {
        setError(res.error ?? "Failed to update archive status.");
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="rounded border"
          />
          Show archived
        </label>

        {canWrite ? (
          <Dialog
            open={createOpen}
            onOpenChange={(open) => {
              setError(null);
              setCreateOpen(open);
            }}
          >
            <DialogTrigger render={<Button />}>New Department</DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create Department</DialogTitle>
                <DialogDescription>
                  Add a new organizational department.
                </DialogDescription>
              </DialogHeader>
              <form action={handleCreate} className="space-y-4">
                {error ? (
                  <p role="alert" className="text-destructive text-sm">
                    {error}
                  </p>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="create-dept-name">Name</Label>
                  <Input
                    id="create-dept-name"
                    name="name"
                    required
                    placeholder="Product Design"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="create-dept-code">Code</Label>
                  <Input
                    id="create-dept-code"
                    name="code"
                    required
                    placeholder="DES"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="create-dept-head">
                    Department Head (optional)
                  </Label>
                  <select
                    id="create-dept-head"
                    name="headEmployeeId"
                    defaultValue=""
                    className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                  >
                    <option value="">None</option>
                    {eligibleHeads.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName} ({emp.employeeCode})
                      </option>
                    ))}
                  </select>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={isPending}>
                    {isPending ? "Saving..." : "Create"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>

      {error && !createOpen && !editing ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {error}
        </div>
      ) : null}

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Department Head</TableHead>
              <TableHead>Active Staff</TableHead>
              <TableHead>Status</TableHead>
              {canWrite ? (
                <TableHead className="text-right">Actions</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleDepartments.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canWrite ? 6 : 5}
                  className="text-muted-foreground text-center"
                >
                  No departments found.
                </TableCell>
              </TableRow>
            ) : (
              visibleDepartments.map((dept) => (
                <TableRow key={dept.id}>
                  <TableCell className="font-mono text-xs">
                    {dept.code}
                  </TableCell>
                  <TableCell className="font-medium">{dept.name}</TableCell>
                  <TableCell>
                    {dept.headEmployee
                      ? `${dept.headEmployee.firstName} ${dept.headEmployee.lastName} (${dept.headEmployee.employeeCode})`
                      : "Unassigned"}
                  </TableCell>
                  <TableCell>{dept.activeEmployeeCount}</TableCell>
                  <TableCell>
                    <Badge variant={dept.isActive ? "default" : "secondary"}>
                      {dept.isActive ? "Active" : "Archived"}
                    </Badge>
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="space-x-2 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setError(null);
                          setEditing(dept);
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isPending}
                        onClick={() => handleArchiveToggle(dept)}
                      >
                        {dept.isActive ? "Archive" : "Restore"}
                      </Button>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {editing ? (
        <Dialog
          open={Boolean(editing)}
          onOpenChange={(open) => {
            if (!open) {
              setError(null);
              setEditing(null);
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Department</DialogTitle>
              <DialogDescription>
                Update department details or assign a department head.
              </DialogDescription>
            </DialogHeader>
            <form action={handleUpdate} className="space-y-4">
              <input type="hidden" name="id" value={editing.id} />
              {error ? (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="edit-dept-name">Name</Label>
                <Input
                  id="edit-dept-name"
                  name="name"
                  required
                  defaultValue={editing.name}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-dept-code">Code</Label>
                <Input
                  id="edit-dept-code"
                  name="code"
                  required
                  defaultValue={editing.code}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-dept-head">
                  Department Head (optional)
                </Label>
                <select
                  id="edit-dept-head"
                  name="headEmployeeId"
                  defaultValue={editing.headEmployeeId ?? ""}
                  className="border-input bg-background flex h-9 w-full rounded-md border px-3 py-1 text-sm"
                >
                  <option value="">None</option>
                  {eligibleHeads.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </div>
              <DialogFooter>
                <Button type="submit" disabled={isPending}>
                  {isPending ? "Saving..." : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
