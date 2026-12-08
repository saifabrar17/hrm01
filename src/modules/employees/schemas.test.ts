import { describe, expect, it } from "vitest";
import { maskNidValue } from "@/modules/employees/components/masked-nid";
import {
  createEmployeeSchema,
  employeeListQuerySchema,
  updateEmployeeSchema,
} from "@/modules/employees/schemas";

describe("employees query & write schemas + NID masking", () => {
  it("applies default sort and pagination and trims search", () => {
    const parsed = employeeListQuerySchema.parse({ search: "  EMP-001  " });
    expect(parsed.search).toBe("EMP-001");
    expect(parsed.sortBy).toBe("employeeCode");
    expect(parsed.sortDir).toBe("asc");
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
  });

  it("treats empty string select params as undefined so filters still work", () => {
    const parsed = employeeListQuerySchema.parse({
      status: "INACTIVE",
      employmentType: "",
      sortBy: "",
      sortDir: "",
      page: "",
    });
    expect(parsed.status).toBe("INACTIVE");
    expect(parsed.employmentType).toBeUndefined();
    expect(parsed.sortBy).toBe("employeeCode");
    expect(parsed.page).toBe(1);
  });

  it("rejects pageSize > 100, page < 1, and invalid sortBy", () => {
    expect(employeeListQuerySchema.safeParse({ pageSize: 101 }).success).toBe(
      false,
    );
    expect(employeeListQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(
      employeeListQuerySchema.safeParse({ sortBy: "baseSalary" }).success,
    ).toBe(false);
  });

  it("lowercases workEmail and rejects negative salary on create/update", () => {
    const created = createEmployeeSchema.parse({
      firstName: "Amina",
      lastName: "Rahman",
      workEmail: "  Amina.Rahman@Company.COM.BD ",
      departmentId: "d1",
      designationId: "g1",
      defaultShiftId: "s1",
      currentJoiningDate: "2026-01-01",
      baseSalary: 55000,
    });
    expect(created.workEmail).toBe("amina.rahman@company.com.bd");

    expect(
      createEmployeeSchema.safeParse({
        ...created,
        baseSalary: -100,
      }).success,
    ).toBe(false);

    expect(
      updateEmployeeSchema.safeParse({
        id: "emp-1",
        firstName: "Amina",
        lastName: "Rahman",
        workEmail: "amina@company.com.bd",
        departmentId: "d1",
        designationId: "g1",
        defaultShiftId: "s1",
        baseSalary: 55000,
      }).success,
    ).toBe(false); // missing updatedAt
  });

  it("masks NID to last 4 digits", () => {
    expect(maskNidValue("1234567890")).toBe("••••••7890");
    expect(maskNidValue("7890")).toBe("7890");
    expect(maskNidValue(null)).toBe("—");
  });
});
