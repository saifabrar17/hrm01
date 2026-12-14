import type { ReactNode } from "react";
import { cn } from "cn";
import { Table } from "@/components/ui/table";

export function DataTable({
  caption,
  ariaLabel,
  filterSlot,
  paginationSlot,
  emptySlot,
  isEmpty = false,
  className,
  children,
}: {
  caption?: string;
  ariaLabel?: string;
  filterSlot?: ReactNode;
  paginationSlot?: ReactNode;
  emptySlot?: ReactNode;
  isEmpty?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("space-y-4", className)}>
      {filterSlot}
      {isEmpty && emptySlot ? (
        emptySlot
      ) : (
        <div className="bg-card overflow-hidden rounded-xl border">
          <Table aria-label={ariaLabel ?? caption}>
            {caption ? <caption className="sr-only">{caption}</caption> : null}
            {children}
          </Table>
        </div>
      )}
      {paginationSlot}
    </div>
  );
}
