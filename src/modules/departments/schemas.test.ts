import { describe, expect, it } from "vitest";
import {
  createDepartmentSchema,
  createDesignationSchema,
} from "@/modules/departments/schemas";

describe("departments & designations schemas", () => {
  it("normalizes department code to uppercase and rejects invalid characters", () => {
    const valid = createDepartmentSchema.safeParse({
      name: "  Engineering  ",
      code: "eng_1",
      headEmployeeId: null,
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.name).toBe("Engineering");
      expect(valid.data.code).toBe("ENG_1");
    }

    const invalid = createDepartmentSchema.safeParse({
      name: "Engineering",
      code: "ENG 1",
    });
    expect(invalid.success).toBe(false);
  });

  it("normalizes empty designation grade to null", () => {
    const res = createDesignationSchema.safeParse({
      title: "  Product Designer ",
      grade: "   ",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.title).toBe("Product Designer");
      expect(res.data.grade).toBeNull();
    }
  });
});
