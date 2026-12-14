import { Building2 } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/modules/auth/dal";
import { LoginForm } from "@/modules/auth/components/login-form";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";

export const instant = false;

export const metadata: Metadata = {
  title: "Sign in",
};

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
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center gap-3">
          <span className="bg-primary text-primary-foreground border-input grid size-10 place-items-center rounded-lg border">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <p className="font-semibold tracking-tight">HRM Portal</p>
        </div>
        <LoginForm nextPath={rawNext ? safeNext : undefined} />
      </div>
    </main>
  );
}
