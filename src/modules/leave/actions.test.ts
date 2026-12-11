// @vitest-environment node
import {
  LeaveDuration,
  LeaveRequestStatus,
  LeaveType,
  Role,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { beforeEach, expect, it, vi } from "vitest";
import { ConflictError, UnauthorizedError } from "@/lib/errors";
import { requirePermission, requireUser } from "@/modules/auth/dal";
import {
  applyLeaveAction,
  cancelLeaveAction,
  correctLeaveAction,
  reviewLeaveAction,
} from "@/modules/leave/actions";
import { cancelLeaveRequest } from "@/modules/leave/cancellation";
import { correctLeaveRequest } from "@/modules/leave/corrections";
import { reviewLeaveRequest } from "@/modules/leave/review";
import { applyLeave } from "@/modules/leave/service";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/auth/dal", () => ({
  requirePermission: vi.fn(),
  requireUser: vi.fn(),
}));
vi.mock("@/modules/leave/cancellation", () => ({
  cancelLeaveRequest: vi.fn(),
}));
vi.mock("@/modules/leave/corrections", () => ({
  correctLeaveRequest: vi.fn(),
}));
vi.mock("@/modules/leave/service", () => ({ applyLeave: vi.fn() }));
vi.mock("@/modules/leave/review", () => ({
  reviewLeaveRequest: vi.fn(),
  assignLeaveReviewer: vi.fn(),
}));

const actor = {
  id: "user",
  employeeId: "employee",
  role: Role.EMPLOYEE,
  email: "employee@example.test",
  departmentId: null,
  managerId: null,
  headedDepartmentIds: [],
};

function requestForm(duration: LeaveDuration = LeaveDuration.FIRST_HALF) {
  const form = new FormData();
  form.set("leaveType", LeaveType.CASUAL);
  form.set("duration", duration);
  form.set("startDate", "2026-12-08");
  form.set("reason", "Personal appointment");
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requirePermission).mockResolvedValue(actor);
});

it("authorizes the submitted approval stage before mutating and refreshes both queues", async () => {
  const manager = { ...actor, role: Role.MANAGER };
  vi.mocked(requirePermission).mockResolvedValue(manager);
  vi.mocked(reviewLeaveRequest).mockResolvedValue({
    status: LeaveRequestStatus.APPROVED,
  });
  const form = new FormData();
  form.set("requestId", "review-request");
  form.set("stage", "manager");
  form.set("decision", "approve");
  await expect(reviewLeaveAction({}, form)).resolves.toEqual({});
  expect(requirePermission).toHaveBeenCalledWith("leave:approve_manager");
  expect(reviewLeaveRequest).toHaveBeenCalledWith(
    manager,
    expect.objectContaining({ stage: "manager", decision: "approve" }),
  );
  expect(revalidatePath).toHaveBeenCalledWith("/leave/approvals/hr");
  expect(revalidatePath).toHaveBeenCalledWith("/leave/approvals");
});

it("withdraws using the signed-in actor and refreshes leave and attendance", async () => {
  vi.mocked(requireUser).mockResolvedValue(actor);
  const form = new FormData();
  form.set("requestId", "request");
  form.set("version", "2026-12-08T08:00:00.000Z");
  form.set("employeeId", "someone-else");
  await expect(cancelLeaveAction({}, form)).resolves.toEqual({});
  expect(cancelLeaveRequest).toHaveBeenCalledWith(actor, {
    requestId: "request",
    version: "2026-12-08T08:00:00.000Z",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/leave");
  expect(revalidatePath).toHaveBeenCalledWith("/attendance");
});

it("requires HR permission before sending a normalized half-day correction to the service", async () => {
  const form = new FormData();
  form.set("requestId", "request");
  form.set("version", "2026-12-08T08:00:00.000Z");
  form.set("decision", "recalculate");
  form.set("startDate", "2026-12-08");
  form.set("duration", LeaveDuration.SECOND_HALF);
  form.set("reason", "Correct the recorded absence");
  vi.mocked(requirePermission).mockRejectedValueOnce(new UnauthorizedError());
  await expect(correctLeaveAction({}, form)).resolves.toMatchObject({
    error: "Authentication required",
  });
  expect(correctLeaveRequest).not.toHaveBeenCalled();
  const hr = { ...actor, role: Role.HR_ADMIN };
  vi.mocked(requirePermission).mockResolvedValueOnce(hr);
  await expect(correctLeaveAction({}, form)).resolves.toEqual({});
  expect(requirePermission).toHaveBeenCalledWith("leave:approve_hr");
  expect(correctLeaveRequest).toHaveBeenCalledWith(
    hr,
    expect.objectContaining({
      startDate: "2026-12-08",
      endDate: "2026-12-08",
      duration: LeaveDuration.SECOND_HALF,
    }),
  );
});

it("submits a single-date half-day for the authorized employee and refreshes My Leave", async () => {
  vi.mocked(applyLeave).mockResolvedValue({
    id: "request",
    status: LeaveRequestStatus.PENDING_HR,
    totalDays: "0.5",
  });
  const form = requestForm();
  form.set("employeeId", "someone-else");
  form.set("endDate", "2026-12-09");

  await expect(applyLeaveAction({}, form)).resolves.toEqual({
    formKey: "request",
    submittedDays: "0.5",
  });
  expect(requirePermission).toHaveBeenCalledWith("leave:apply");
  expect(applyLeave).toHaveBeenCalledWith(actor, {
    leaveType: LeaveType.CASUAL,
    duration: LeaveDuration.FIRST_HALF,
    startDate: "2026-12-08",
    endDate: "2026-12-08",
    reason: "Personal appointment",
  });
  expect(revalidatePath).toHaveBeenCalledWith("/leave");
});

it("rejects unauthenticated submissions before calling the service", async () => {
  vi.mocked(requirePermission).mockRejectedValue(new UnauthorizedError());
  await expect(applyLeaveAction({}, requestForm())).resolves.toMatchObject({
    error: "Authentication required",
  });
  expect(applyLeave).not.toHaveBeenCalled();
});

it("requires a full-day end date and retains the draft key after a backend rejection", async () => {
  await expect(
    applyLeaveAction({}, requestForm(LeaveDuration.FULL_DAY)),
  ).resolves.toMatchObject({
    error: "Enter a valid end date.",
  });
  expect(applyLeave).not.toHaveBeenCalled();

  vi.mocked(applyLeave).mockRejectedValue(
    new ConflictError("This request overlaps an occupied leave slot."),
  );
  await expect(
    applyLeaveAction({ formKey: "previous" }, requestForm()),
  ).resolves.toEqual({
    formKey: "previous",
    error: "This request overlaps an occupied leave slot.",
  });
  expect(revalidatePath).not.toHaveBeenCalled();
});
