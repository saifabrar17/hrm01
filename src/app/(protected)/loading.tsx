export default function ProtectedLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading workspace content"
      className="mx-auto max-w-6xl space-y-6"
    >
      <div className="bg-card h-24 animate-pulse rounded-xl border" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="bg-card h-28 animate-pulse rounded-xl border" />
        <div className="bg-card h-28 animate-pulse rounded-xl border" />
        <div className="bg-card h-28 animate-pulse rounded-xl border" />
        <div className="bg-card h-28 animate-pulse rounded-xl border" />
      </div>
      <div className="bg-card h-64 animate-pulse rounded-xl border" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
