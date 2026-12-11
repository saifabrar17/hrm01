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
  Palette,
  Users,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  WorkspaceLink,
  WorkspaceMenu,
} from "@/components/workspace-navigation";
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
    <div className="min-h-screen md:grid md:grid-cols-[15rem_minmax(0,1fr)] lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="bg-card text-accent-text sr-only z-50 rounded-lg px-4 py-2 font-semibold focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <aside className="bg-sidebar text-sidebar-foreground border-sidebar-border relative border-b p-4 md:sticky md:top-0 md:h-dvh md:self-start md:overflow-y-auto md:border-r md:border-b-0">
        <Link
          href="/dashboard"
          className="mr-14 flex min-h-10 items-center gap-3 rounded-lg md:mr-0"
        >
          <span className="bg-sidebar-primary text-sidebar-primary-foreground border-input grid size-10 shrink-0 place-items-center rounded-lg border">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <span className="text-base font-semibold tracking-tight">
            HRM Portal
          </span>
        </Link>
        <WorkspaceMenu>
          <nav aria-label="Main navigation" className="mt-6 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <WorkspaceLink
                  key={item.href}
                  href={item.href}
                  prefetch={item.prefetch}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  {item.label}
                </WorkspaceLink>
              );
            })}
          </nav>
          <nav
            aria-label="Settings"
            className="border-sidebar-border mt-5 space-y-1 border-t pt-4"
          >
            <p className="text-muted-foreground px-3 pb-1 text-xs font-semibold">
              Settings
            </p>
            <WorkspaceLink href="/settings/appearance">
              <Palette className="size-4 shrink-0" aria-hidden="true" />
              Theme / Appearance
            </WorkspaceLink>
          </nav>
          <div className="border-sidebar-border mt-5 space-y-3 border-t pt-4">
            <div className="px-2">
              <p className="truncate text-sm font-medium">{user.email}</p>
              <p className="text-muted-foreground text-xs">
                {user.role.replaceAll("_", " ")}
              </p>
            </div>
            <form action={logoutAction}>
              <Button
                type="submit"
                variant="outline"
                size="default"
                className="w-full"
              >
                Sign out
              </Button>
            </form>
          </div>
        </WorkspaceMenu>
      </aside>
      <main
        id="main-content"
        tabIndex={-1}
        className="min-w-0 p-4 focus:outline-none md:p-6 lg:p-8"
      >
        {children}
      </main>
    </div>
  );
}
