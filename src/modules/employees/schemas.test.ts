import { describe, expect, it } from "vitest";
import { maskNidValue } from "@/modules/employees/components/masked-nid";
import { employeeListQuerySchema } from "@/modules/employees/schemas";

describe("employees query schema & NID masking", () => {
  it("applies default sort and pagination and trims search", () => {
    const parsed = employeeListQuerySchema.parse({ search: "  EMP-001  " });
    expect(parsed.search).toBe("EMP-001");
    expect(parsed.sortBy).toBe("employeeCode");
    expect(parsed.sortDir).toBe("asc");
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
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

  it("masks NID to last 4 digits", () => {
    expect(maskNidValue("1234567890")).toBe("••••••7890");
    expect(maskNidValue("7890")).toBe("7890");
    expect(maskNidValue(null)).toBe("—");
  });
});
