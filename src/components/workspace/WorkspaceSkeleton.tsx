import { SkeletonRow } from '../ui/StateViews';

export function WorkspaceSkeleton() {
  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 lg:py-12" aria-busy="true" aria-label="Loading project workspace">
      <SkeletonRow className="h-3.5 w-40 mb-6" />

      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 pb-8 border-b border-line">
        <div className="flex items-start gap-4 max-w-3xl flex-1">
          <SkeletonRow className="w-12 h-12 rounded-lg shrink-0" />
          <div className="flex-1 space-y-3">
            <SkeletonRow className="h-3.5 w-56" />
            <SkeletonRow className="h-9 w-2/3" />
            <SkeletonRow className="h-5 w-full max-w-xl" />
            <SkeletonRow className="h-3.5 w-72" />
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <SkeletonRow className="h-9 w-24" />
          <SkeletonRow className="h-9 w-20" />
          <SkeletonRow className="h-9 w-28" />
        </div>
      </div>

      <div className="flex items-center gap-6 py-3.5 border-b border-line">
        <SkeletonRow className="h-4 w-16" />
        <SkeletonRow className="h-4 w-14" />
        <SkeletonRow className="h-4 w-20" />
        <SkeletonRow className="h-4 w-12" />
        <SkeletonRow className="h-4 w-16" />
        <SkeletonRow className="h-4 w-14" />
      </div>

      <div className="py-10 grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-8 space-y-6">
          <SkeletonRow className="aspect-[16/9] w-full rounded-lg" />
          <SkeletonRow className="h-5 w-40" />
          <div className="space-y-2.5">
            <SkeletonRow className="h-4 w-full" />
            <SkeletonRow className="h-4 w-11/12" />
            <SkeletonRow className="h-4 w-4/5" />
          </div>
        </div>
        <div className="lg:col-span-4 space-y-6">
          <div className="border-t border-line pt-4 space-y-2">
            <SkeletonRow className="h-3.5 w-24" />
            <SkeletonRow className="h-4 w-3/4" />
          </div>
          <div className="border-t border-line pt-4 space-y-2">
            <SkeletonRow className="h-3.5 w-28" />
            <SkeletonRow className="h-4 w-full" />
            <SkeletonRow className="h-3.5 w-2/3" />
          </div>
          <div className="border-t border-line pt-4 space-y-2">
            <SkeletonRow className="h-3.5 w-32" />
            <SkeletonRow className="h-4 w-1/2" />
            <SkeletonRow className="h-4 w-2/3" />
          </div>
        </div>
      </div>
    </div>
  );
}
