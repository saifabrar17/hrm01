import { ArrowRight, Building2 } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const instant = false;

export default function Home() {
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <section className="bg-card w-full max-w-xl space-y-5 rounded-2xl border p-6 sm:p-10">
        <span className="bg-accent text-accent-foreground grid size-12 place-items-center rounded-xl">
          <Building2 className="size-6" aria-hidden="true" />
        </span>
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            HRM Portal
          </h1>
          <p className="text-muted-foreground">
            Employee records, attendance, and leave in one workspace.
          </p>
        </div>
        <Link href="/login" className={buttonVariants({ size: "lg" })}>
          Sign in <ArrowRight aria-hidden="true" />
        </Link>
      </section>
    </main>
  );
}
