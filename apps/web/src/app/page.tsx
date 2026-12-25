import Link from "next/link";
import { HeroPhysicsPlate } from "@/components/HeroPhysicsPlate";
import { ProblemStarter, RecentLessonsShelf } from "@/components/ProblemStarter";
import { LessonCatalog } from "@/components/LessonCatalog";

export default function HomePage() {
  return (
    <div>
      {/* Hero Section with Laboratory Coordinate Backdrop */}
      <section className="bg-lab-grid border-b border-[#dce1e1]">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-14">
          <div className="grid items-center gap-8 lg:grid-cols-12 lg:gap-10">
            {/* Left Column: Academic Headline + Problem Composer */}
            <div className="lg:col-span-7">
              <h1 className="font-academic text-3xl leading-[1.22] font-semibold tracking-tight text-balance text-[#16262e] sm:text-4xl lg:text-[34px] xl:text-[42px]">
                边画边讲，让物理看得懂、听得明。
              </h1>
              <p className="mt-3.5 max-w-xl text-sm leading-relaxed text-[#526066] sm:text-base">
                先看一节示范微课，或连接模型后输入题目、粘贴截图。跟着板书看受力图、光路和公式推导，点选图中对象就能追问。
              </p>

              <ProblemStarter />
            </div>

            {/* Right Column: Live Chalkboard Physics Plate */}
            <div className="lg:col-span-5">
              <HeroPhysicsPlate />
            </div>
          </div>
        </div>
      </section>

      {/* Quiet Academic Methodology Strip */}
      <section className="border-b border-[#dce1e1] bg-white">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-7 sm:grid-cols-3 sm:px-6">
          <div className="border-l-2 border-[#1b4d7e] pl-4">
            <h2 className="font-academic text-base font-semibold text-[#16262e]">
              先解方程，再动粉笔
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#526066]">
              对可复算的方程进行数值校验，便于对照板书与计算结果。
            </p>
          </div>
          <div className="border-l-2 border-[#1f6f54] pl-4">
            <h2 className="font-academic text-base font-semibold text-[#16262e]">
              按物理定律约束绘板
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#526066]">
              支持力垂直斜面、绳子相切滑轮、折射遵循斯涅尔定律、洛伦兹力指向圆心，图形与公式严格对应。
            </p>
          </div>
          <div className="border-l-2 border-[#b83b2e] pl-4">
            <h2 className="font-academic text-base font-semibold text-[#16262e]">
              点击板书随时插讲
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#526066]">
              听讲过程中点选黑板上任意力箭头或推导式，系统立即暂停主线并画出辅助标注为你答疑。
            </p>
          </div>
        </div>
      </section>

      {/* Recent Generated Lessons (rendered only when history exists) */}
      <RecentLessonsShelf />

      {/* Domain-Filtered Built-in Curriculum Archive */}
      <LessonCatalog />

      {/* Understated Academic Footer */}
      <footer className="border-t border-[#dce1e1] bg-white/70">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-[#7b888e] sm:px-6">
          <span>ChalkAI Physics · AI 物理板书老师</span>
          <div className="flex items-center gap-4">
            <Link href="/lesson/incline-static-01" className="hover:text-[#16262e]">
              示范微课
            </Link>
            <a href="#catalog" className="hover:text-[#16262e]">
              课程档案
            </a>
            <Link href="/licenses" className="hover:text-[#16262e]">
              开源许可
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
