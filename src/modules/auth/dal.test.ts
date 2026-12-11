// @vitest-environment node
import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";

const mockCookieGet = vi.fn();
const mockCookieSet = vi.fn();
const mockCookieDelete = vi.fn();
const mockValidateSession = vi.fn();

vi.mock("next/cache", () => ({ io: vi.fn(async () => {}) }));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
    set: mockCookieSet,
    delete: mockCookieDelete,
  })),
}));

vi.mock("@/modules/auth/session", async () => {
  const actual = await vi.importActual<typeof import("@/modules/auth/session")>(
    "@/modules/auth/session",
  );
  return {
    ...actual,
    validateSession: mockValidateSession,
  };
});

describe("auth data access layer (dal.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getCurrentUser never writes cookies and returns null when unauthenticated", async () => {
    const { getCurrentUser } = await import("@/modules/auth/dal");
    mockCookieGet.mockReturnValue(undefined);

    const user = await getCurrentUser();
    expect(user).toBeNull();
    expect(mockCookieSet).not.toHaveBeenCalled();
    expect(mockCookieDelete).not.toHaveBeenCalled();
  });

  it("requireUser throws UnauthorizedError when unauthenticated", async () => {
    const { requireUser } = await import("@/modules/auth/dal");
    mockCookieGet.mockReturnValue(undefined);

    await expect(requireUser()).rejects.toBeInstanceOf(UnauthorizedError);
    expect(mockCookieSet).not.toHaveBeenCalled();
  });

  it("requirePermission throws ForbiddenError when denied and returns user when allowed", async () => {
    const { requirePermission } = await import("@/modules/auth/dal");
    mockCookieGet.mockReturnValue({ value: "valid-token" });
    mockValidateSession.mockResolvedValue({
      sessionId: "sess-1",
      user: {
        id: "u-1",
        email: "emp@hrm.local",
        role: Role.EMPLOYEE,
        employeeId: "emp-1",
        departmentId: "dept-1",
        managerId: null,
        headedDepartmentIds: [],
      },
    });

    await expect(requirePermission("users:manage")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(requirePermission("leave:apply")).resolves.toMatchObject({
      id: "u-1",
      role: Role.EMPLOYEE,
    });
    expect(mockCookieSet).not.toHaveBeenCalled();
    expect(mockCookieDelete).not.toHaveBeenCalled();
  });
});
