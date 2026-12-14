import { Inbox, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";

export function EmptyState({
  variant = "no-data",
  title,
  description,
  action,
  className,
}: {
  variant?: "no-data" | "no-matches";
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  const Icon = variant === "no-matches" ? SearchX : Inbox;

  return (
    <div
      className={cn(
        "bg-card flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center",
        className,
      )}
    >
      <span className="bg-muted text-muted-foreground mb-3 grid size-10 place-items-center rounded-full border">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {description ? (
        <p className="text-muted-foreground mt-1 max-w-md text-sm">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
