import { io } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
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
import { formatDhakaDate, toDhakaDateString } from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { LeaveRolloverForm } from "@/modules/leave/components/leave-rollover-form";
import { leaveTypeLabels } from "@/modules/leave/labels";
import {
  leaveRolloverPermission,
  previewLeaveRollover,
} from "@/modules/leave/rollover";

export const instant = false;

export default async function LeaveRolloverPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string | string[] }>;
}) {
  const actor = await requirePageUser("/leave/rollover");
  if (!hasPermission(actor.role, leaveRolloverPermission)) notFound();
  await io();
  const now = new Date();
  const dhakaDate = toDhakaDateString(now);
  const currentYear = Number(dhakaDate.slice(0, 4));
  const defaultYear =
    dhakaDate.slice(5, 7) === "12" ? currentYear : currentYear - 1;
  const { year: queryYear } = await searchParams;
  const selectedYear =
    typeof queryYear === "string" && /^\d{4}$/.test(queryYear)
      ? Number(queryYear)
      : defaultYear;
  const year =
    selectedYear >= 1900 && selectedYear <= currentYear
      ? selectedYear
      : defaultYear;
  const preview = await previewLeaveRollover(actor, year, undefined, now);

  return (
    <main className="max-w-6xl space-y-5">
      <Link href="/leave/approvals/hr" className="text-sm underline">
        HR Leave Reviews
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">
        Year-end leave rollover
      </h1>
      <form className="flex flex-wrap items-end gap-2">
        <div className="space-y-2">
          <Label htmlFor="rollover-year">Year to close</Label>
          <Input
            id="rollover-year"
            name="year"
            type="number"
            min={1900}
            max={currentYear}
            defaultValue={year}
            key={year}
            required
          />
        </div>
        <Button type="submit" variant="outline">
          Load preview
        </Button>
      </form>
      {preview.completedAt ? (
        <p role="status">
          {year} rollover completed on{" "}
          {formatDhakaDate(new Date(preview.completedAt))}.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {preview.totals.close} days close in {year}, {preview.totals.carry}{" "}
            carry into {preview.nextYear}, and {preview.totals.expire} expire.
          </p>
          {preview.blockers.length > 0 && (
            <ul className="space-y-1 text-sm" aria-label="Rollover blockers">
              {preview.blockers.map((message, index) => (
                <li key={`${index}:${message}`}>{message}</li>
              ))}
            </ul>
          )}
          {preview.rows.length > 0 && (
            <Table aria-label="Leave rollover preview">
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Leave type</TableHead>
                  <TableHead>Reserved</TableHead>
                  <TableHead>Accrual to post</TableHead>
                  <TableHead>Balance to close</TableHead>
                  <TableHead>Carry forward</TableHead>
                  <TableHead>Expire</TableHead>
                  <TableHead>New-year grant</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.rows.map((row) => (
                  <TableRow key={`${row.employeeCode}:${row.leaveType}`}>
                    <TableCell>
                      {row.employeeName}{" "}
                      <span className="text-muted-foreground">
                        {row.employeeCode}
                      </span>
                    </TableCell>
                    <TableCell>{leaveTypeLabels[row.leaveType]}</TableCell>
                    <TableCell>{row.pending}</TableCell>
                    <TableCell>{row.accrual}</TableCell>
                    <TableCell>{row.close}</TableCell>
                    <TableCell>{row.carry}</TableCell>
                    <TableCell>{row.expire}</TableCell>
                    <TableCell>{row.grant}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {preview.blockers.length === 0 && (
            <LeaveRolloverForm
              key={preview.version}
              year={year}
              version={preview.version}
            />
          )}
        </>
      )}
    </main>
  );
}
