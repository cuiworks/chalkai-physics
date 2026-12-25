import { Suspense } from "react";
import { LessonPlayer } from "@/components/LessonPlayer";

export default async function DevLessonsPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const sp = process.env.NEXT_PUBLIC_LOCAL_APP === "1" ? { id: undefined } : await searchParams;
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">正在加载白板播放器...</div>}>
      <LessonPlayer initialLessonId={sp.id} />
    </Suspense>
  );
}
