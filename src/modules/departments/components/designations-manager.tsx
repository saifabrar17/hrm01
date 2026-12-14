"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  createDesignationAction,
  setDesignationArchiveAction,
  updateDesignationAction,
} from "@/modules/departments/actions";

export interface DesignationRow {
  id: string;
  title: string;
  grade: string | null;
  isActive: boolean;
  activeEmployeeCount: number;
}

export function DesignationsManager({
  designations,
  canWrite,
}: {
  designations: DesignationRow[];
  canWrite: boolean;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<DesignationRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<DesignationRow | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const visibleDesignations = showArchived
    ? designations
    : designations.filter((d) => d.isActive);

  function handleCreate(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const res = await createDesignationAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Failed to create designation.");
        return;
      }
      setCreateOpen(false);
    });
  }

  function handleUpdate(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const res = await updateDesignationAction(formData);
      if (!res.ok) {
        setError(res.error ?? "Failed to update designation.");
        return;
      }
      setEditing(null);
    });
  }

  function handleArchiveToggle(desig: DesignationRow) {
    setError(null);
    setArchiveError(null);
    startTransition(async () => {
      const res = await setDesignationArchiveAction(desig.id, !desig.isActive);
      if (!res.ok) {
        const message = res.error ?? "Failed to update archive status.";
        if (desig.isActive) {
          setArchiveError(message);
        } else {
          setError(message);
        }
        return;
      }
      setArchiveTarget(null);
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
            <DialogTrigger render={<Button />}>New Designation</DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create Designation</DialogTitle>
                <DialogDescription>
                  Add a standardized job title and optional grade.
                </DialogDescription>
              </DialogHeader>
              <form action={handleCreate} className="space-y-4">
                {error ? (
                  <p role="alert" className="text-destructive text-sm">
                    {error}
                  </p>
                ) : null}
                <div className="space-y-2">
                  <Label htmlFor="create-desig-title">Title</Label>
                  <Input
                    id="create-desig-title"
                    name="title"
                    required
                    placeholder="Product Designer"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="create-desig-grade">Grade (optional)</Label>
                  <Input
                    id="create-desig-grade"
                    name="grade"
                    placeholder="L2"
                  />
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

      <DataTable
        caption="Designations"
        isEmpty={visibleDesignations.length === 0}
        emptySlot={
          <EmptyState
            variant="no-data"
            title="No designations found"
            description={
              showArchived
                ? "No designations exist yet."
                : "No active designations found. Try showing archived designations."
            }
          />
        }
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Title</TableHead>
            <TableHead scope="col">Grade</TableHead>
            <TableHead scope="col">Active Staff</TableHead>
            <TableHead scope="col">Status</TableHead>
            {canWrite ? (
              <TableHead scope="col" className="text-right">
                Actions
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {visibleDesignations.map((desig) => (
            <TableRow key={desig.id}>
              <TableCell className="font-medium">{desig.title}</TableCell>
              <TableCell>{desig.grade ?? "—"}</TableCell>
              <TableCell className="tabular-nums">
                {desig.activeEmployeeCount}
              </TableCell>
              <TableCell>
                <StatusBadge tone={desig.isActive ? "success" : "info"}>
                  {desig.isActive ? "Active" : "Archived"}
                </StatusBadge>
              </TableCell>
              {canWrite ? (
                <TableCell className="space-x-2 text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setError(null);
                      setEditing(desig);
                    }}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isPending}
                    onClick={() => {
                      if (desig.isActive) {
                        setArchiveError(null);
                        setArchiveTarget(desig);
                      } else {
                        handleArchiveToggle(desig);
                      }
                    }}
                  >
                    {desig.isActive ? "Archive" : "Restore"}
                  </Button>
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </DataTable>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setArchiveError(null);
            setArchiveTarget(null);
          }
        }}
        title={
          archiveTarget
            ? `Archive ${archiveTarget.title}?`
            : "Archive designation?"
        }
        description="Archived designations are hidden from default selection lists. Active employees must be reassigned first."
        confirmLabel="Archive designation"
        variant="destructive"
        pending={isPending}
        error={archiveError}
        onConfirm={() => {
          if (archiveTarget) handleArchiveToggle(archiveTarget);
        }}
      />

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
              <DialogTitle>Edit Designation</DialogTitle>
              <DialogDescription>Update job title or grade.</DialogDescription>
            </DialogHeader>
            <form action={handleUpdate} className="space-y-4">
              <input type="hidden" name="id" value={editing.id} />
              {error ? (
                <p role="alert" className="text-destructive text-sm">
                  {error}
                </p>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="edit-desig-title">Title</Label>
                <Input
                  id="edit-desig-title"
                  name="title"
                  required
                  defaultValue={editing.title}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-desig-grade">Grade (optional)</Label>
                <Input
                  id="edit-desig-grade"
                  name="grade"
                  defaultValue={editing.grade ?? ""}
                />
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
