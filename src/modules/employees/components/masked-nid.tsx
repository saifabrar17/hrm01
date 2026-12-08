"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function maskNidValue(nid: string | null): string {
  if (!nid) {
    return "—";
  }
  if (nid.length <= 4) {
    return nid;
  }
  return `${"•".repeat(nid.length - 4)}${nid.slice(-4)}`;
}

export function MaskedNid({ nid }: { nid: string | null }) {
  const [revealed, setRevealed] = useState(false);

  if (!nid) {
    return <span>—</span>;
  }

  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{revealed ? nid : maskNidValue(nid)}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setRevealed((prev) => !prev)}
      >
        {revealed ? "Hide NID" : "Reveal NID"}
      </Button>
    </span>
  );
}
