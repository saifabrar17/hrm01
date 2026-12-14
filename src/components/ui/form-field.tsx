"use client";

import { useId, type ReactNode } from "react";
import { cn } from "cn";
import { Label } from "@/components/ui/label";

export interface FormFieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

export function FormField({
  label,
  htmlFor,
  helpText,
  error,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  helpText?: string;
  error?: string | null;
  required?: boolean;
  className?: string;
  children: ReactNode | ((controlProps: FormFieldControlProps) => ReactNode);
}) {
  const generatedId = useId();
  const fieldId = htmlFor ?? generatedId;
  const helpId = helpText ? `${fieldId}-help` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;

  const controlProps: FormFieldControlProps = {
    id: fieldId,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(error ? { "aria-invalid": true } : {}),
  };

  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={fieldId}>
        <span>{label}</span>
        {required ? (
          <span className="text-danger" aria-hidden="true">
            *
          </span>
        ) : null}
      </Label>
      {typeof children === "function" ? children(controlProps) : children}
      {helpText ? (
        <p id={helpId} className="text-muted-foreground text-xs">
          {helpText}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-danger text-xs font-medium"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
