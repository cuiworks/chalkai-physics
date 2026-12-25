"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { SAMPLE_LESSONS } from "@/lib/sampleLessons";
import { useShowUsage, withUsageParam } from "@/lib/usageMetrics";

type BranchFilter = "all" | "mechanics" | "kinematics" | "em" | "optics-waves";

const BRANCH_TABS: { key: BranchFilter; label: string }[] = [
  { key: "all", label: "全部专题" },
  { key: "mechanics", label: "力学" },
  { key: "kinematics", label: "运动学" },
  { key: "em", label: "电学与电磁" },
  { key: "optics-waves", label: "光学与波动" },
];

function lessonBranch(domains: string[]): BranchFilter {
  if (domains.some((d) => d === "electricity" || d === "electromagnetism")) return "em";
  if (domains.some((d) => d === "optics" || d === "thermal-waves")) return "optics-waves";
  if (domains.includes("kinematics")) return "kinematics";
  return "mechanics";
}

function branchLabel(branch: BranchFilter): string {
  switch (branch) {
    case "mechanics":
      return "力学";
    case "kinematics":
      return "运动学";
    case "em":
      return "电磁学";
    case "optics-waves":
      return "光学与波动";
    default:
      return "综合";
  }
}

export function LessonCatalog() {
  const showUsage = useShowUsage();
  const [branch, setBranch] = useState<BranchFilter>("all");

  const filtered = useMemo(() => {
    if (branch === "all") return SAMPLE_LESSONS;
    return SAMPLE_LESSONS.filter((l) => lessonBranch(l.meta.domains) === branch);
  }, [branch]);

  return (
    <section id="catalog" className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#dce1e1] pb-4">
        <div>
          <h2 className="font-academic text-2xl font-semibold text-[#16262e]">
            经典物理示范课档案
          </h2>
          <p className="mt-1 text-sm text-[#526066]">
            涵盖力学、运动学、电路、磁场偏转、几何光学与机械波，点开即可观看完整同步板书
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="按物理分支筛选">
          {BRANCH_TABS.map((tab) => {
            const active = tab.key === branch;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setBranch(tab.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-[#16262e] text-white"
                    : "text-[#526066] hover:bg-[#16262e]/6 hover:text-[#16262e]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((lesson) => {
          const br = lessonBranch(lesson.meta.domains);
          const cleanTitle = (lesson.title ?? lesson.id).replace(/^.+?·\s*/, "");
          const isConcept = lesson.meta.mode === "concept";
          return (
            <Link
              key={lesson.id}
              href={withUsageParam(`/lesson/${lesson.id}`, showUsage)}
              className="group flex flex-col justify-between rounded-lg border border-[#dce1e1] bg-white p-5 transition hover:border-[#1b4d7e]/60"
            >
              <div>
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        lesson.meta.grade === "junior"
                          ? "font-medium text-[#1f6f54]"
                          : "font-medium text-[#1b4d7e]"
                      }
                    >
                      {lesson.meta.grade === "junior" ? "初中" : "高中"}
                    </span>
                    <span className="text-[#c5ced1]">/</span>
                    <span className="text-[#526066]">
                      {isConcept ? "概念精讲" : branchLabel(br)}
                    </span>
                  </div>
                  <span className="text-[#7b888e]">{lesson.steps.length} 步</span>
                </div>

                <h3 className="font-academic mt-2.5 text-lg font-semibold text-[#16262e] transition group-hover:text-[#1b4d7e]">
                  {cleanTitle}
                </h3>

                {lesson.meta.problem && (
                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#526066]">
                    {lesson.meta.problem.text}
                  </p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#eef0f0] pt-3">
                {lesson.meta.knowledgePoints.slice(0, 3).map((kp) => (
                  <span
                    key={kp}
                    className="rounded bg-[#faf9f5] px-2 py-0.5 text-[11px] text-[#526066]"
                  >
                    {kp}
                  </span>
                ))}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
