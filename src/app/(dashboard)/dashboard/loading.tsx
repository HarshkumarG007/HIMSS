import { SkeletonBlock, SkeletonCards, SkeletonTable } from "@/components/LoadingSkeleton";

export default function DashboardLoading() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <SkeletonBlock className="h-7 w-64" />
        <SkeletonBlock className="h-4 w-96 max-w-full" />
      </div>
      <SkeletonCards count={6} label="Loading hospital dashboard metrics..." />
      <div className="grid gap-6 lg:grid-cols-2">
        <SkeletonTable rows={4} label="Loading today's appointments..." />
        <SkeletonTable rows={4} label="Loading active inpatients..." />
      </div>
    </div>
  );
}
