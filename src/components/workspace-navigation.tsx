"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function WorkspaceMenu({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const open = openPath === path;

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpenPath(null);
        buttonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-controls="workspace-menu"
        aria-expanded={open}
        onClick={() => setOpenPath(open ? null : path)}
        className="bg-background border-input hover:bg-accent focus-visible:outline-ring absolute top-4 right-4 grid size-10 place-items-center rounded-lg border md:hidden"
      >
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      <div id="workspace-menu" className={open ? "block" : "hidden md:block"}>
        {children}
      </div>
    </>
  );
}

export function WorkspaceLink({
  href,
  prefetch,
  children,
}: {
  href: string;
  prefetch?: boolean;
  children: ReactNode;
}) {
  const path = usePathname();
  const active =
    href === path || (href === "/employees" && path.startsWith("/employees/"));

  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-current={active ? "page" : undefined}
      className="text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:border-sidebar-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground flex min-h-10 items-center gap-2.5 rounded-lg border-l-2 border-transparent px-3 py-2 text-sm font-medium transition-colors"
    >
      {children}
    </Link>
  );
}
