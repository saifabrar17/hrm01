import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ChangePasswordForm } from "@/modules/auth/components/change-password-form";
import { requirePageUser } from "@/modules/auth/dal";

export const instant = false;

export default async function DashboardPage() {
  const user = await requirePageUser("/dashboard");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div className="border-b pb-4">
        <h1 className="text-2xl font-semibold tracking-tight">HRM Dashboard</h1>
        <p className="text-muted-foreground text-sm">
          Signed in as {user.email} ({user.role})
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Account Summary</CardTitle>
          <CardDescription>
            Role-based access control is active for your session.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p>
            <span className="font-medium">Email:</span> {user.email}
          </p>
          <p>
            <span className="font-medium">Role:</span> {user.role}
          </p>
          <p>
            <span className="font-medium">Employee ID:</span>{" "}
            {user.employeeId ?? "System Account"}
          </p>
        </CardContent>
      </Card>

      <ChangePasswordForm />
    </div>
  );
}
