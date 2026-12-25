import Link from "next/link";
import { ArrowDown } from "lucide-react";
import { HeroPhysicsPlate } from "@/components/HeroPhysicsPlate";
import { ProblemStarter, RecentLessonsShelf } from "@/components/ProblemStarter";
import { LessonCatalog } from "@/components/LessonCatalog";
import { SAMPLE_LESSONS } from "@/lib/sampleLessons";

export default function HomePage() {
  return (
    <>
      <section className="bg-lab-grid border-b border-[#dce1e1]">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-10">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2 lg:mb-7">
            <h1 className="font-academic text-xl font-semibold tracking-tight text-balance max-[360px]:text-lg sm:text-3xl xl:text-4xl">
              边画边讲，让物理看得懂、听得明。
            </h1>
            <a href="#catalog" className="hidden items-center gap-1 text-sm font-medium text-[#1b4d7e] hover:underline sm:inline-flex">
              全部 {SAMPLE_LESSONS.length} 节示范课 <ArrowDown size={15} />
            </a>
          </div>
          <div className="grid items-start gap-5 md:grid-cols-2 md:items-center lg:gap-10">
            <HeroPhysicsPlate />
            <ProblemStarter />
          </div>
        </div>
      </section>

      <RecentLessonsShelf />
      <LessonCatalog />

      <footer className="border-t border-[#dce1e1] bg-white/70">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-[#526066] sm:px-6">
          <span>ChalkAI Physics · AI 物理板书老师</span>
          <Link href="/licenses" className="hover:text-[#16262e]">开源许可</Link>
        </div>
      </footer>
    </>
  );
}
