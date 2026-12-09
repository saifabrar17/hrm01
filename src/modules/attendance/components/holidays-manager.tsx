"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  createPublicHolidayAction,
  togglePublicHolidayArchiveAction,
  updatePublicHolidayAction,
} from "@/modules/attendance/actions";

export interface PublicHolidayRowView {
  id: string;
  name: string;
  dateStr: string;
  dateLabel: string;
  year: number;
  isLunar: boolean;
  isActive: boolean;
  notes: string | null;
}

export function HolidaysManager({
  holidays,
  canManage,
}: {
  holidays: PublicHolidayRowView[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDate, setCreateDate] = useState("");
  const [createLunar, setCreateLunar] = useState(false);
  const [createNotes, setCreateNotes] = useState("");

  const [editItem, setEditItem] = useState<PublicHolidayRowView | null>(null);
  const [editName, setEditName] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editLunar, setEditLunar] = useState(false);
  const [editNotes, setEditNotes] = useState("");

  function openEdit(item: PublicHolidayRowView) {
    setError(null);
    setEditItem(item);
    setEditName(item.name);
    setEditDate(item.dateStr);
    setEditLunar(item.isLunar);
    setEditNotes(item.notes ?? "");
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    const fd = new FormData();
    fd.set("name", createName);
    fd.set("date", createDate);
    fd.set("isLunar", String(createLunar));
    fd.set("notes", createNotes);

    startTransition(async () => {
      const res = await createPublicHolidayAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Unable to create holiday.");
        return;
      }
      const count = res.recomputedCount ?? 0;
      setCreateOpen(false);
      setCreateName("");
      setCreateDate("");
      setCreateLunar(false);
      setCreateNotes("");
      setStatusMsg(
        count > 0
          ? `Holiday created on a finalized date: ${count} existing attendance row(s) recalculated.`
          : `Holiday created. 0 existing attendance row(s) recalculated.`,
      );
      router.refresh();
    });
  }

  function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editItem) return;
    setError(null);
    setStatusMsg(null);
    const fd = new FormData();
    fd.set("id", editItem.id);
    fd.set("name", editName);
    fd.set("date", editDate);
    fd.set("isLunar", String(editLunar));
    fd.set("notes", editNotes);

    startTransition(async () => {
      const res = await updatePublicHolidayAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Unable to update holiday.");
        return;
      }
      const count = res.recomputedCount ?? 0;
      setEditItem(null);
      setStatusMsg(
        count > 0
          ? `Holiday updated on a finalized date: ${count} existing attendance row(s) recalculated.`
          : `Holiday updated. 0 existing attendance row(s) recalculated.`,
      );
      router.refresh();
    });
  }

  function handleToggleArchive(item: PublicHolidayRowView) {
    setError(null);
    setStatusMsg(null);
    const fd = new FormData();
    fd.set("id", item.id);
    fd.set("isActive", String(!item.isActive));

    startTransition(async () => {
      const res = await togglePublicHolidayArchiveAction(fd);
      if (!res.ok) {
        setError(res.error ?? "Unable to update holiday status.");
        return;
      }
      const count = res.recomputedCount ?? 0;
      const verb = item.isActive ? "archived" : "unarchived";
      setStatusMsg(
        count > 0
          ? `Holiday ${verb}: ${count} existing attendance row(s) recalculated.`
          : `Holiday ${verb}. 0 existing attendance row(s) recalculated.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {canManage ? (
        <div className="flex justify-end">
          <Button
            type="button"
            onClick={() => {
              setError(null);
              setCreateOpen(true);
            }}
          >
            Add Public Holiday
          </Button>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {error}
        </div>
      ) : null}
      {statusMsg ? (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
        >
          {statusMsg}
        </div>
      ) : null}

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Notes</TableHead>
              {canManage ? <TableHead>Actions</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {holidays.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canManage ? 6 : 5}
                  className="text-muted-foreground py-8 text-center text-sm"
                >
                  No public holidays found.
                </TableCell>
              </TableRow>
            ) : (
              holidays.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">
                    {item.dateLabel}
                  </TableCell>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>
                    {item.isLunar ? (
                      <Badge variant="secondary">Lunar</Badge>
                    ) : (
                      <Badge variant="outline">Fixed</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={item.isActive ? "default" : "outline"}>
                      {item.isActive ? "Active" : "Archived"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {item.notes ?? "—"}
                  </TableCell>
                  {canManage ? (
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEdit(item)}
                          disabled={isPending}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleToggleArchive(item)}
                          disabled={isPending}
                        >
                          {item.isActive ? "Archive" : "Unarchive"}
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Public Holiday</DialogTitle>
            <DialogDescription>
              Un-punched attendance rows on this date will be recalculated
              automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="create-holiday-name">Holiday Name</Label>
              <Input
                id="create-holiday-name"
                value={createName}
                onChange={(e) => setCreateName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="create-holiday-date">Date (Asia/Dhaka)</Label>
              <Input
                id="create-holiday-date"
                type="date"
                value={createDate}
                onChange={(e) => setCreateDate(e.target.value)}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={createLunar}
                onChange={(e) => setCreateLunar(e.target.checked)}
              />
              Lunar / moon-sighting holiday
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="create-holiday-notes">Notes (optional)</Label>
              <Input
                id="create-holiday-notes"
                value={createNotes}
                onChange={(e) => setCreateNotes(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Saving..." : "Save Holiday"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(editItem)}
        onOpenChange={(open) => {
          if (!open) setEditItem(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Public Holiday</DialogTitle>
            <DialogDescription>
              Changing the date recalculates un-punched attendance rows on both
              old and new dates.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-holiday-name">Holiday Name</Label>
              <Input
                id="edit-holiday-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-holiday-date">Date (Asia/Dhaka)</Label>
              <Input
                id="edit-holiday-date"
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={editLunar}
                onChange={(e) => setEditLunar(e.target.checked)}
              />
              Lunar / moon-sighting holiday
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="edit-holiday-notes">Notes (optional)</Label>
              <Input
                id="edit-holiday-notes"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditItem(null)}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? "Saving..." : "Update Holiday"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
