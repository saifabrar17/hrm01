"use client";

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
  changePasswordAction,
  type FormActionState,
} from "@/modules/auth/actions";

const initialState: FormActionState = {};

export function ChangePasswordForm() {
  const [state, formAction, isPending] = useActionState(
    changePasswordAction,
    initialState,
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Change password</CardTitle>
        <CardDescription>
          Minimum 10 characters (max 72 bytes). Updating your password signs out
          other active sessions.
        </CardDescription>
      </CardHeader>
      <form action={formAction}>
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

          <FormField label="Current Password" required>
            {(props) => (
              <Input
                {...props}
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            )}
          </FormField>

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

        <CardFooter className="pt-4">
          <Button type="submit" disabled={isPending}>
            {isPending ? "Updating..." : "Update password"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}
