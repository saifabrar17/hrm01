import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/dal";
import { ForgotPasswordForm } from "@/modules/auth/components/forgot-password-form";

export const instant = false;

export default async function ForgotPasswordPage() {
  const user = await getCurrentUser();
  if (user) {
    redirect("/dashboard");
  }

  return (
    <main className="bg-muted/30 flex min-h-screen items-center justify-center p-4">
      <ForgotPasswordForm />
    </main>
  );
}
