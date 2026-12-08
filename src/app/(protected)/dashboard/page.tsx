import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { logoutAction } from "@/modules/auth/actions";
import { ChangePasswordForm } from "@/modules/auth/components/change-password-form";
import { requirePageUser } from "@/modules/auth/dal";

export const instant = false;

export default async function DashboardPage() {
  const user = await requirePageUser("/dashboard");

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 p-6">
      <div className="flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            HRM Dashboard
          </h1>
          <p className="text-muted-foreground text-sm">
            Signed in as {user.email} ({user.role})
          </p>
        </div>
        <form action={logoutAction}>
          <Button type="submit" variant="outline">
            Sign out
          </Button>
        </form>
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
    </main>
  );
}
