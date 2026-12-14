// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import Link from "next/link";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { StatCard } from "@/components/ui/stat-card";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

describe("shared UI primitives", () => {
  it("renders PageHeader with a single h1, description, and action", () => {
    render(
      <PageHeader
        title="Employees"
        description="Company employee directory."
        action={<button type="button">New Employee</button>}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Employees" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Company employee directory.")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New Employee" }),
    ).toBeInTheDocument();
  });

  it("renders EmptyState for no-data and no-matches variants", () => {
    const { rerender } = render(
      <EmptyState variant="no-data" title="No items" description="Add one." />,
    );
    expect(screen.getByText("No items")).toBeInTheDocument();

    rerender(
      <EmptyState
        variant="no-matches"
        title="No matching employees"
        action={<Link href="/employees">Reset filters</Link>}
      />,
    );
    expect(screen.getByText("No matching employees")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reset filters" })).toHaveAttribute(
      "href",
      "/employees",
    );
  });

  it("renders StatCard states and optional link", () => {
    const { rerender } = render(
      <StatCard
        label="Active staff"
        value={42}
        detail="Currently active"
        href="/employees?status=ACTIVE"
        hrefLabel="View active"
      />,
    );
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View active" })).toHaveAttribute(
      "href",
      "/employees?status=ACTIVE",
    );

    rerender(
      <StatCard label="Attendance today" value={0} state="unavailable" />,
    );
    expect(screen.getByText("Unavailable")).toBeInTheDocument();

    rerender(<StatCard label="Attendance today" value={0} state="loading" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("connects FormField label, helpText, and error via aria attributes", () => {
    render(
      <FormField
        label="Work Email"
        required
        helpText="Use your company email."
        error="Invalid email address."
      >
        {(props) => <input type="email" {...props} />}
      </FormField>,
    );

    const input = screen.getByLabelText(/Work Email/);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain("-help");
    expect(input.getAttribute("aria-describedby")).toContain("-error");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Invalid email address.",
    );
  });

  it("renders Select with FormField accessibility attributes", () => {
    render(
      <FormField
        label="Department"
        required
        helpText="Choose the primary department."
        error="Department is required."
      >
        {(props) => (
          <Select {...props} name="departmentId" defaultValue="">
            <option value="">Select department</option>
            <option value="eng">Engineering</option>
          </Select>
        )}
      </FormField>,
    );

    const select = screen.getByRole("combobox", { name: /Department/ });
    expect(select).toHaveAttribute("data-slot", "select");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select.getAttribute("aria-describedby")).toContain("-help");
    expect(select.getAttribute("aria-describedby")).toContain("-error");
  });

  it("renders DataTable empty slot when isEmpty is true", () => {
    render(
      <DataTable
        caption="Test table"
        isEmpty
        emptySlot={<EmptyState title="Nothing here" />}
      >
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Col</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Row</TableCell>
          </TableRow>
        </TableBody>
      </DataTable>,
    );

    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("invokes onConfirm and shows error in ConfirmDialog", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="Archive Engineering?"
        description="This hides the department."
        confirmLabel="Archive department"
        variant="destructive"
        error="Cannot archive with active staff."
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Cannot archive with active staff.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Archive department" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
