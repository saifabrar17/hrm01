import Link from "next/link";
import {
  Building2,
  Briefcase,
  CalendarDays,
  CalendarCheck,
  ClipboardList,
  ClipboardCheck,
  Clock,
  LayoutDashboard,
  Users,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { logoutAction } from "@/modules/auth/actions";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { getAccessScope } from "@/modules/auth/scope";

export const instant = false;

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requirePageUser();
  const attendanceScope = getAccessScope(user, "attendance");

  const navItems = [
    {
      href: "/dashboard",
      label: "Dashboard",
      icon: LayoutDashboard,
      visible: true,
    },
    {
      href: "/attendance",
      label: "Attendance",
      icon: Clock,
      visible: hasPermission(user.role, "attendance:read"),
    },
    {
      href: "/attendance/team",
      label: "Team Attendance",
      icon: UsersRound,
      visible: attendanceScope === "team" || attendanceScope === "all",
    },
    {
      href: "/attendance/company",
      label: "Company Attendance",
      icon: ClipboardList,
      visible: attendanceScope === "all",
    },
    {
      href: "/attendance/holidays",
      label: "Public Holidays",
      icon: CalendarDays,
      visible: hasPermission(user.role, "holidays:manage"),
    },
    {
      href: "/leave",
      label: "My Leave",
      icon: CalendarCheck,
      visible: hasPermission(user.role, "leave:read"),
      prefetch: false,
    },
    {
      href: "/leave/approvals/hr",
      label: "HR Leave Reviews",
      icon: ClipboardCheck,
      visible: hasPermission(user.role, "leave:approve_hr"),
    },
    {
      href: "/leave/approvals",
      label: "Manager Leave Reviews",
      icon: ClipboardCheck,
      visible: hasPermission(user.role, "leave:approve_manager"),
    },
    {
      href: "/employees",
      label: "Employees",
      icon: Users,
      visible: hasPermission(user.role, "employees:read"),
    },
    {
      href: "/departments",
      label: "Departments",
      icon: Building2,
      visible: hasPermission(user.role, "departments:read"),
    },
    {
      href: "/designations",
      label: "Designations",
      icon: Briefcase,
      visible: hasPermission(user.role, "departments:read"),
    },
  ].filter((item) => item.visible);

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="bg-muted/30 flex w-full flex-col justify-between border-b p-4 md:w-64 md:border-r md:border-b-0">
        <div className="space-y-6">
          <div className="px-2">
            <Link
              href="/dashboard"
              className="text-lg font-semibold tracking-tight"
            >
              HRM Portal
            </Link>
            <p className="text-muted-foreground text-xs">{user.role}</p>
          </div>

          <nav aria-label="Main navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={item.prefetch}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors"
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="mt-6 space-y-3 border-t pt-4">
          <div className="px-2">
            <p className="truncate text-xs font-medium">{user.email}</p>
          </div>
          <form action={logoutAction}>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              className="w-full"
            >
              Sign out
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex-1 p-6">{children}</div>
    </div>
  );
}
