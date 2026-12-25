import { readFileSync } from "node:fs";
import path from "node:path";
import Link from "next/link";

export const metadata = { title: "开源许可 · ChalkAI Physics" };

const documents = [
  ["项目声明", "NOTICE"],
  ["Apache License 2.0 原文", "LICENSE"],
  ["教学内容许可", "CONTENT_LICENSE.md"],
  ["名称与标识", "TRADEMARKS.md"],
  ["第三方软件与字体", "THIRD_PARTY_NOTICES.md"],
];

export default function LicensesPage() {
  return (
    <article className="mx-auto max-w-3xl px-5 py-12 text-[#16262e] sm:py-16">
      <Link href="/" className="text-sm text-[#1b4d7e] hover:underline">← 返回首页</Link>
      <h1 className="font-academic mt-6 text-3xl font-semibold">开源许可</h1>
      <p className="mt-4 leading-7 text-[#526066]">
        ChalkAI Physics 的自有代码、文档和原创示范课采用 Apache License 2.0。
        本地上传的题目和生成的讲解不会自动采用该许可。第三方软件和字体各有授权条款。
      </p>
      <div className="mt-8 divide-y divide-[#dce1e1] border-y border-[#dce1e1]">
        {documents.map(([label, file]) => (
          <details key={file}>
            <summary className="cursor-pointer py-4 font-medium hover:text-[#1b4d7e]">{label}</summary>
            <pre className="mb-5 rounded-lg bg-white p-4 text-sm leading-6 whitespace-pre-wrap break-words text-[#334750]">
              {readFileSync(path.resolve(process.cwd(), "../..", file), "utf8").trim()}
            </pre>
          </details>
        ))}
      </div>
      <p className="mt-6 text-sm leading-6 text-[#526066]">
        本机版和容器的发行目录中另附第三方许可汇编 <code className="break-all">THIRD_PARTY_LICENSES.txt</code>。
      </p>
    </article>
  );
}
