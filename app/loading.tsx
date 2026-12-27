export default function Loading() {
  return (
    <main aria-busy="true">
      <div className="wrap py-14">
        <div className="h-4 w-28 animate-pulse rounded-full bg-surface-2" />
        <div className="mt-4 h-10 w-[min(520px,80%)] animate-pulse rounded-2xl bg-surface-2" />
        <div className="mt-3 h-4 w-[min(420px,70%)] animate-pulse rounded-full bg-surface-2" />
        <div className="market-grid mt-10" aria-hidden="true">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="aspect-square animate-pulse bg-surface-2" />
              <div className="space-y-2 p-3">
                <div className="h-3 w-1/2 animate-pulse rounded-full bg-surface-2" />
                <div className="h-4 w-3/4 animate-pulse rounded-full bg-surface-2" />
              </div>
            </div>
          ))}
        </div>
        <p className="sr-only" role="status">Loading…</p>
      </div>
    </main>
  );
}
