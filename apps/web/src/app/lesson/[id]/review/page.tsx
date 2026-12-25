import { SAMPLE_LESSONS } from "@/lib/sampleLessons";
import { SavedLesson } from "@/components/SavedLesson";
import { TeacherReview } from "@/components/TeacherReview";

export function generateStaticParams() {
  return ["new", "saved", ...SAMPLE_LESSONS.map(l => l.id)].map(id => ({ id }));
}

export default async function LessonReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (id === "saved") return <SavedLesson review />;
  return <TeacherReview lessonId={id} />;
}
