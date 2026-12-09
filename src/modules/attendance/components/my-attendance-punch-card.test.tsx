import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyAttendancePunchCard } from "@/modules/attendance/components/my-attendance-punch-card";

const mockRefresh = vi.fn();
const mockCheckInAction = vi.fn();
const mockCheckOutAction = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

vi.mock("@/modules/attendance/actions", () => ({
  checkInAction: (...args: unknown[]) => mockCheckInAction(...args),
  checkOutAction: (...args: unknown[]) => mockCheckOutAction(...args),
}));

const BASE_SHIFT = {
  name: "Regular (9-5)",
  code: "REG",
  startTime: "09:00",
  endTime: "17:00",
  graceMinutes: 15,
};

describe("MyAttendancePunchCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows friendly error message when Check In fails due to early window", async () => {
    mockCheckInAction.mockResolvedValueOnce({
      ok: false,
      error: "Check-in opens at 06:00",
    });

    render(
      <MyAttendancePunchCard
        punchState={{ kind: "CAN_CHECK_IN" }}
        todayDateLabel="09 Dec 2026"
        shift={BASE_SHIFT}
        openRecord={null}
        todayRecord={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check In" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Check-in opens at 06:00",
      );
    });
  });

  it("shows friendly error message when Check In fails due to already checked in", async () => {
    mockCheckInAction.mockResolvedValueOnce({
      ok: false,
      error: "You have already checked in for this shift date.",
    });

    render(
      <MyAttendancePunchCard
        punchState={{ kind: "CAN_CHECK_IN" }}
        todayDateLabel="09 Dec 2026"
        shift={BASE_SHIFT}
        openRecord={null}
        todayRecord={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check In" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "You have already checked in for this shift date.",
      );
    });
  });

  it("shows friendly error message when Check Out fails due to 5-minute minimum", async () => {
    mockCheckOutAction.mockResolvedValueOnce({
      ok: false,
      error: "You can check out at least 5 minutes after checking in.",
    });

    render(
      <MyAttendancePunchCard
        punchState={{ kind: "CAN_CHECK_OUT" }}
        todayDateLabel="09 Dec 2026"
        shift={BASE_SHIFT}
        openRecord={{
          id: "rec_1",
          attendanceDateLabel: "09 Dec 2026",
          status: "PRESENT",
          checkInLabel: "09:00 AM",
          checkOutLabel: null,
          lateMinutes: 0,
          workedMinutes: 0,
          isOverridden: false,
          overrideReason: null,
        }}
        todayRecord={null}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Check Out" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "You can check out at least 5 minutes after checking in.",
      );
    });
  });

  it("renders WEEKEND state clearly without check-in buttons", () => {
    render(
      <MyAttendancePunchCard
        punchState={{ kind: "WEEKEND" }}
        todayDateLabel="11 Dec 2026"
        shift={BASE_SHIFT}
        openRecord={null}
        todayRecord={null}
      />,
    );

    expect(screen.getByText("WEEKEND")).toBeInTheDocument();
    expect(
      screen.getByText("Today is a scheduled weekly off-day."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check In" })).toBeNull();
  });

  it("renders HOLIDAY state clearly without check-in buttons", () => {
    render(
      <MyAttendancePunchCard
        punchState={{ kind: "HOLIDAY" }}
        todayDateLabel="16 Dec 2026"
        shift={BASE_SHIFT}
        openRecord={null}
        todayRecord={null}
      />,
    );

    expect(screen.getByText("HOLIDAY")).toBeInTheDocument();
    expect(screen.getByText("Today is a public holiday.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check In" })).toBeNull();
  });
});
