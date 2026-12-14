import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function StatCard({
  label,
  value,
  detail,
  href,
  hrefLabel,
  state = "default",
  icon,
  className,
}: {
  label: string;
  value: ReactNode;
  detail?: string;
  href?: string;
  hrefLabel?: string;
  state?: "default" | "empty" | "unavailable" | "loading";
  icon?: ReactNode;
  className?: string;
}) {
  const displayValue =
    state === "loading"
      ? "Loading…"
      : state === "unavailable"
        ? "Unavailable"
        : value;

  return (
    <Card size="sm" className={cn("h-full justify-between", className)}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {label}
        </CardTitle>
        {icon ? (
          <span className="text-muted-foreground shrink-0" aria-hidden="true">
            {icon}
          </span>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-1.5">
        <p
          className={cn(
            "text-2xl font-semibold tracking-tight tabular-nums",
            state === "loading" &&
              "text-muted-foreground animate-pulse text-base",
            state === "unavailable" && "text-muted-foreground text-base",
            state === "empty" && "text-muted-foreground",
          )}
        >
          {displayValue}
        </p>
        {detail ? (
          <CardDescription className="text-xs">{detail}</CardDescription>
        ) : null}
        {href ? (
          <Link
            href={href}
            prefetch={false}
            className="text-accent-text focus-visible:outline-ring inline-flex items-center gap-1 pt-1 text-xs font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {hrefLabel ?? "View details"}
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
