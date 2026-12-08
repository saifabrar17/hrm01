import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/dal";
import { LoginForm } from "@/modules/auth/components/login-form";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";

export const instant = false;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getCurrentUser();
  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : undefined;
  const safeNext = sanitizeRedirectPath(rawNext, "/dashboard");

  if (user) {
    redirect(safeNext);
  }

  return (
    <main className="bg-muted/30 flex min-h-screen items-center justify-center p-4">
      <LoginForm nextPath={rawNext ? safeNext : undefined} />
    </main>
  );
}
