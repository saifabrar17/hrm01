import {
  ArrowUpRight,
  CalendarCheck,
  ClipboardList,
  Clock,
  Users,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChangePasswordForm } from "@/modules/auth/components/change-password-form";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";

export const instant = false;

export default async function DashboardPage() {
  const user = await requirePageUser("/dashboard");
  const role = user.role
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  const shortcuts = [
    {
      href: "/attendance",
      label: "Time and check-in",
      description: "Clock in or view your time records.",
      icon: Clock,
      visible: hasPermission(user.role, "attendance:read"),
    },
    {
      href: "/leave",
      label: "Leave balances and requests",
      description: "View balances and manage leave requests.",
      icon: CalendarCheck,
      visible: hasPermission(user.role, "leave:read"),
    },
    {
      href: "/employees",
      label: "Employee Directory",
      description: "Find coworkers and their work information.",
      icon: Users,
      visible: hasPermission(user.role, "employees:read"),
    },
    {
      href: "/leave/approvals/hr",
      label: "HR Leave Reviews",
      description: "Open the HR leave review queue.",
      icon: ClipboardList,
      visible: hasPermission(user.role, "leave:approve_hr"),
    },
    {
      href: "/leave/approvals",
      label: "Manager Leave Reviews",
      description: "Open your assigned leave review queue.",
      icon: ClipboardList,
      visible: hasPermission(user.role, "leave:approve_manager"),
    },
  ].filter(({ visible }) => visible);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header className="bg-card rounded-xl border p-5 sm:p-7">
        <span className="bg-accent text-accent-foreground mb-4 inline-flex rounded-md px-2.5 py-1 text-xs font-semibold">
          {role}
        </span>
        <h1 className="mb-2 text-3xl font-semibold tracking-tight sm:text-4xl">
          HRM Dashboard
        </h1>
        <p className="text-muted-foreground text-sm">
          Open your daily HR tools and manage your account.
        </p>
      </header>

      <section aria-labelledby="quick-access" className="space-y-3">
        <h2 id="quick-access" className="text-lg font-semibold">
          Quick access
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shortcuts.map(({ href, label, description, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              prefetch={false}
              className="bg-card text-card-foreground hover:bg-accent focus-visible:outline-ring group grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 rounded-xl border p-4 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span className="bg-accent text-accent-foreground grid size-10 place-items-center rounded-lg">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span>
                <span className="block text-sm font-semibold">{label}</span>
                <span className="text-muted-foreground mt-1 block text-sm">
                  {description}
                </span>
              </span>
              <ArrowUpRight
                className="text-accent-foreground size-4"
                aria-hidden="true"
              />
            </Link>
          ))}
        </div>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card className="h-full">
          <CardHeader>
            <CardTitle>
              <h2>Account Summary</h2>
            </CardTitle>
            <CardDescription>Your HRM account details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              <span className="font-medium">Email:</span>{" "}
              <span className="break-all">{user.email}</span>
            </p>
            <p>
              <span className="font-medium">Role:</span> {role}
            </p>
            <p>
              <span className="font-medium">Employee ID:</span>{" "}
              {user.employeeId ?? "System Account"}
            </p>
          </CardContent>
        </Card>

        <ChangePasswordForm />
      </div>
    </div>
  );
}
import Link from "next/link";
