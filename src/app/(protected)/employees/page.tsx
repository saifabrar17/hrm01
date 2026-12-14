import Link from "next/link";
import { Role } from "@prisma/client";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge, employeeStatusTone } from "@/components/ui/status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { listDepartments } from "@/modules/departments/service";
import {
  employeeListQuerySchema,
  type EmployeeListQuery,
} from "@/modules/employees/schemas";
import { listEmployees } from "@/modules/employees/service";

export const instant = false;

function strParam(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser("/employees");
  const rawParams = await searchParams;
  const isAdmin = user.role === Role.SUPER_ADMIN || user.role === Role.HR_ADMIN;
  const canWrite = hasPermission(user.role, "employees:write");

  const parsedQuery = employeeListQuerySchema.safeParse({
    search: strParam(rawParams.search),
    departmentId: strParam(rawParams.departmentId),
    status: strParam(rawParams.status),
    employmentType: strParam(rawParams.employmentType),
    managerId: strParam(rawParams.managerId),
    sortBy: strParam(rawParams.sortBy),
    sortDir: strParam(rawParams.sortDir),
    page: strParam(rawParams.page),
    pageSize: strParam(rawParams.pageSize),
  });

  const queryInput: EmployeeListQuery = parsedQuery.success
    ? parsedQuery.data
    : employeeListQuerySchema.parse({});

  const [result, departments] = await Promise.all([
    listEmployees(user, queryInput),
    listDepartments({ includeArchived: false }),
  ]);

  const buildPageHref = (targetPage: number) => {
    const sp = new URLSearchParams();
    if (queryInput.search) sp.set("search", queryInput.search);
    if (queryInput.departmentId)
      sp.set("departmentId", queryInput.departmentId);
    if (isAdmin && queryInput.status) sp.set("status", queryInput.status);
    if (isAdmin && queryInput.employmentType)
      sp.set("employmentType", queryInput.employmentType);
    if (isAdmin && queryInput.managerId)
      sp.set("managerId", queryInput.managerId);
    if (queryInput.sortBy) sp.set("sortBy", queryInput.sortBy);
    if (queryInput.sortDir) sp.set("sortDir", queryInput.sortDir);
    sp.set("page", String(targetPage));
    return `/employees?${sp.toString()}`;
  };

  const hasActiveFilters = Boolean(
    queryInput.search ||
    queryInput.departmentId ||
    (isAdmin &&
      (queryInput.status || queryInput.employmentType || queryInput.managerId)),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        title="Employees"
        description={
          isAdmin
            ? "Search, filter, and browse all employee records."
            : "Company employee directory."
        }
        action={
          canWrite ? (
            <Link
              href="/employees/new"
              className={buttonVariants({ size: "lg" })}
            >
              New Employee
            </Link>
          ) : null
        }
      />

      <DataTable
        caption="Employee directory"
        isEmpty={result.items.length === 0}
        filterSlot={
          <search>
            <form
              key={JSON.stringify(queryInput)}
              method="GET"
              action="/employees"
              className="bg-card flex flex-wrap items-end gap-3 rounded-xl border p-4"
            >
              <div className="min-w-48 flex-1 space-y-1">
                <label htmlFor="search" className="text-xs font-medium">
                  Search
                </label>
                <Input
                  id="search"
                  name="search"
                  placeholder="Name, code, or email"
                  defaultValue={queryInput.search ?? ""}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="departmentId" className="text-xs font-medium">
                  Department
                </label>
                <select
                  id="departmentId"
                  name="departmentId"
                  defaultValue={queryInput.departmentId ?? ""}
                  className="border-input bg-background flex h-9 rounded-md border px-3 py-1 text-sm"
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              {isAdmin ? (
                <>
                  <div className="space-y-1">
                    <label htmlFor="status" className="text-xs font-medium">
                      Status
                    </label>
                    <select
                      id="status"
                      name="status"
                      defaultValue={queryInput.status ?? ""}
                      className="border-input bg-background flex h-9 rounded-md border px-3 py-1 text-sm"
                    >
                      <option value="">All Statuses</option>
                      <option value="ACTIVE">Active</option>
                      <option value="INACTIVE">Inactive</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="employmentType"
                      className="text-xs font-medium"
                    >
                      Employment Type
                    </label>
                    <select
                      id="employmentType"
                      name="employmentType"
                      defaultValue={queryInput.employmentType ?? ""}
                      className="border-input bg-background flex h-9 rounded-md border px-3 py-1 text-sm"
                    >
                      <option value="">All Types</option>
                      <option value="PROBATION">Probation</option>
                      <option value="PERMANENT">Permanent</option>
                    </select>
                  </div>
                </>
              ) : null}

              <div className="space-y-1">
                <label htmlFor="sortBy" className="text-xs font-medium">
                  Sort By
                </label>
                <select
                  id="sortBy"
                  name="sortBy"
                  defaultValue={queryInput.sortBy ?? "employeeCode"}
                  className="border-input bg-background flex h-9 rounded-md border px-3 py-1 text-sm"
                >
                  <option value="employeeCode">Employee Code</option>
                  <option value="name">Name</option>
                  <option value="department">Department</option>
                  <option value="currentJoiningDate">Joining Date</option>
                  <option value="status">Status</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="sortDir" className="text-xs font-medium">
                  Order
                </label>
                <select
                  id="sortDir"
                  name="sortDir"
                  defaultValue={queryInput.sortDir ?? "asc"}
                  className="border-input bg-background flex h-9 rounded-md border px-3 py-1 text-sm"
                >
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
              </div>

              <Button type="submit">Apply</Button>
            </form>
          </search>
        }
        emptySlot={
          <EmptyState
            variant={hasActiveFilters ? "no-matches" : "no-data"}
            title={
              hasActiveFilters ? "No matching employees" : "No employees yet"
            }
            description={
              hasActiveFilters
                ? "Try adjusting or clearing your search and filter criteria."
                : "Employee records will appear here once added."
            }
            action={
              hasActiveFilters ? (
                <Link
                  href="/employees"
                  className={buttonVariants({ variant: "outline" })}
                >
                  Reset filters
                </Link>
              ) : null
            }
          />
        }
        paginationSlot={
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p className="text-muted-foreground">
              Showing page {result.page} of {result.totalPages} ({result.total}{" "}
              total)
            </p>
            <div className="flex gap-2">
              {result.page > 1 ? (
                <Link
                  href={buildPageHref(result.page - 1)}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Previous
                </Link>
              ) : null}
              {result.page < result.totalPages ? (
                <Link
                  href={buildPageHref(result.page + 1)}
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Next
                </Link>
              ) : null}
            </div>
          </div>
        }
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Code</TableHead>
            <TableHead scope="col">Name</TableHead>
            <TableHead scope="col">Work Email</TableHead>
            <TableHead scope="col">Department</TableHead>
            <TableHead scope="col">Designation</TableHead>
            <TableHead scope="col">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {result.items.map((emp) => (
            <TableRow key={emp.id}>
              <TableCell className="font-mono text-xs">
                {emp.employeeCode}
              </TableCell>
              <TableCell className="font-medium">
                <Link
                  href={`/employees/${emp.id}`}
                  className="text-accent-text hover:underline"
                >
                  {emp.firstName} {emp.lastName}
                </Link>
              </TableCell>
              <TableCell>{emp.workEmail}</TableCell>
              <TableCell>{emp.department.name}</TableCell>
              <TableCell>{emp.designation.title}</TableCell>
              <TableCell>
                <StatusBadge tone={employeeStatusTone[emp.status]}>
                  {emp.status}
                </StatusBadge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </DataTable>
    </div>
  );
}
