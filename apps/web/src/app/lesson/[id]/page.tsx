import { SAMPLE_LESSONS } from "@/lib/sampleLessons";
import { SavedLesson } from "@/components/SavedLesson";
import { LiveLessonPlayer } from "@/components/LiveLessonPlayer";

export function generateStaticParams() {
  return ["new", "saved", ...SAMPLE_LESSONS.map(l => l.id)].map(id => ({ id }));
}

export default async function LessonPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id === "saved") return <SavedLesson />;
  return <LiveLessonPlayer lessonId={id} />;
}
