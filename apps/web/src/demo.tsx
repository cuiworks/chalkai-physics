import { createRoot } from "react-dom/client";
import { useRef } from "react";
import { LessonPlayer } from "./components/LessonPlayer";
import { SAMPLE_LESSONS } from "./lib/sampleLessons";

function Demo() {
  const help = useRef<HTMLDialogElement>(null);
  return (
    <>
      <header className="flex h-14 items-center justify-between gap-2 border-b border-[#dce1e1] px-3 sm:px-5">
        <h1 className="font-academic text-sm font-semibold sm:text-lg">
          ChalkAI Physics <span className="ml-1 text-xs font-normal sm:text-sm">{SAMPLE_LESSONS.length} 节示范课</span>
        </h1>
        <button className="shrink-0 text-sm text-[#1b4d7e] hover:underline" onClick={() => help.current?.showModal()}>
          使用说明
        </button>
      </header>
      <LessonPlayer standalone />
      <dialog ref={help} aria-label="使用说明"
        className="m-auto max-h-[85dvh] w-[min(32rem,92vw)] rounded-xl bg-white p-5 text-sm leading-6 backdrop:bg-black/50">
        <form method="dialog" className="mb-3 flex items-center justify-between">
          <h2 className="font-academic text-lg font-semibold">使用说明</h2>
          <button className="rounded-md bg-[#1b4d7e] px-3 py-1 text-white">关闭</button>
        </form>
        <p>左上角换课，点击板书暂停或继续。拖动下方进度条，或点回放按钮重听当前步骤。</p>
        <p className="mt-2">板书和字幕可以离线观看。点喇叭开启浏览器朗读，部分系统语音需要联网。</p>
        <p className="mt-2">这是单文件示范版。想讲自己的题、追问或导出 PDF，请打开 ChalkAI Physics 本机版。</p>
        <details className="mt-3 border-t border-[#dce1e1] pt-3">
          <summary className="cursor-pointer text-[#1b4d7e]">开源许可与第三方声明</summary>
          <pre className="mt-2 max-h-52 overflow-auto text-xs break-all whitespace-pre-wrap">
            {document.querySelector<HTMLTemplateElement>("#notices")?.content.textContent}
          </pre>
        </details>
      </dialog>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Demo />);
