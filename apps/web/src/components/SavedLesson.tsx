"use client";

import { useEffect, useState } from "react";
import { LiveLessonPlayer } from "./LiveLessonPlayer";
import { TeacherReview } from "./TeacherReview";

// Generated lesson IDs are only known on the user's machine, after static export.
export function SavedLesson({ review = false }: { review?: boolean }) {
  const [id, setId] = useState("");
  useEffect(() => setId(window.location.pathname.split("/")[2]), []);
  if (!id) return null;
  return review ? <TeacherReview lessonId={id} /> : <LiveLessonPlayer lessonId={id} />;
}
