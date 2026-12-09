import Link from "next/link";
import { notFound } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HolidaysManager } from "@/modules/attendance/components/holidays-manager";
import { publicHolidayListQuerySchema } from "@/modules/attendance/schemas";
import { listPublicHolidays } from "@/modules/attendance/service";
import { formatDhakaDate, toDhakaDateString } from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";

export const instant = false;

function strParam(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function PublicHolidaysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser("/attendance/holidays");
  if (!hasPermission(user.role, "holidays:manage")) {
    notFound();
  }

  const rawParams = await searchParams;
  const parsed = publicHolidayListQuerySchema.safeParse({
    year: strParam(rawParams.year),
    includeArchived: strParam(rawParams.includeArchived) === "true",
  });

  const query = parsed.success ? parsed.data : { includeArchived: false };
  const holidays = await listPublicHolidays(user, query);

  return (
    <main className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Public Holidays
          </h1>
          <p className="text-muted-foreground text-sm">
            Manage annual public holidays (Asia/Dhaka). Changes automatically
            recalculate un-punched attendance rows.
          </p>
        </div>

        <form method="GET" className="flex flex-wrap items-center gap-3">
          <label htmlFor="year" className="text-sm font-medium">
            Year
          </label>
          <Input
            id="year"
            name="year"
            type="number"
            min={2000}
            max={2100}
            defaultValue={query.year ?? ""}
            placeholder="All years"
            className="w-28"
          />
          <label className="flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              name="includeArchived"
              value="true"
              defaultChecked={query.includeArchived}
            />
            Include archived
          </label>
          <Button type="submit" variant="outline" size="sm">
            Apply
          </Button>
          <Link
            href="/attendance/holidays"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Reset
          </Link>
        </form>
      </div>

      <HolidaysManager
        canManage={hasPermission(user.role, "holidays:manage")}
        holidays={holidays.map((h) => ({
          id: h.id,
          name: h.name,
          dateStr: toDhakaDateString(h.date),
          dateLabel: formatDhakaDate(h.date),
          year: h.year,
          isLunar: h.isLunar,
          isActive: h.isActive,
          notes: h.notes,
        }))}
      />
    </main>
  );
}
