"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  resetPasswordAction,
  type FormActionState,
} from "@/modules/auth/actions";

const initialState: FormActionState = {};

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, formAction, isPending] = useActionState(
    resetPasswordAction,
    initialState,
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="text-2xl font-semibold tracking-tight">
            Reset password
          </h1>
        </CardTitle>
        <CardDescription>
          Choose a new password (minimum 10 characters, maximum 72 bytes).
        </CardDescription>
      </CardHeader>
      <form action={formAction}>
        <input type="hidden" name="token" value={token} />
        <CardContent className="space-y-4">
          {state.error ? (
            <div
              role="alert"
              className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
            >
              {state.error}
            </div>
          ) : null}

          {state.success ? (
            <div
              role="status"
              className="border-success bg-success-surface text-success rounded-md border px-3 py-2 text-sm"
            >
              {state.success}
            </div>
          ) : null}

          <FormField
            label="New Password"
            required
            helpText="Minimum 10 characters, maximum 72 bytes."
          >
            {(props) => (
              <Input
                {...props}
                name="newPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
              />
            )}
          </FormField>
        </CardContent>

        <CardFooter className="flex flex-col gap-3 pt-4">
          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending ? "Resetting..." : "Reset password"}
          </Button>
          <Link
            href="/login"
            className="text-muted-foreground hover:text-foreground text-xs underline"
          >
            Back to sign in
          </Link>
        </CardFooter>
      </form>
    </Card>
  );
}
