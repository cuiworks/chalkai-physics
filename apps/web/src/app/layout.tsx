import { LocalSettingsProvider, SettingsButton } from "@/components/LocalSettings";
import type { Metadata } from "next";
import Link from "next/link";
import "lxgw-wenkai-webfont/lxgwwenkai-regular.css";
import "lxgw-wenkai-webfont/lxgwwenkai-bold.css";
import "@fontsource/noto-serif-sc/400.css";
import "@fontsource/noto-serif-sc/700.css";
import "@fontsource/noto-sans-sc/400.css";
import "@fontsource/noto-sans-sc/700.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChalkAI Physics · AI 物理板书老师",
  description: "在本机打开 ChalkAI Physics，跟着语音看受力图、光路和公式一步步画出来。随时暂停，点选图形追问。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen antialiased">
        <LocalSettingsProvider>
          <header className="sticky top-0 z-30 border-b border-[#dce1e1] bg-[#faf9f5]/92 backdrop-blur-md">
            <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 max-[360px]:px-2 sm:px-6">
              <Link href="/" className="group flex items-center gap-2 sm:gap-2.5 text-[#16262e]">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#16262e]/15 bg-[#16262e] text-[#faf9f5] shadow-xs transition group-hover:bg-[#1b4d7e]">
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path d="M2 17 12 5l4 3L6 20z" fill="currentColor" />
                    <path d="M10 20h11M17 11q2 2 0 4m3-7q4 5 0 10" stroke="#7dd3fc" strokeWidth="1.7" strokeLinecap="round" />
                  </svg>
                </span>
                <span className="flex items-baseline gap-2">
                  <span className="font-academic text-base font-semibold whitespace-nowrap text-[#16262e] max-[360px]:text-sm sm:text-lg sm:tracking-wide">
                    ChalkAI Physics
                  </span>
                  <span className="hidden text-xs text-[#7b888e] md:inline">
                    AI 物理板书老师
                  </span>
                </span>
              </Link>

              <nav className="flex items-center gap-1 text-sm font-medium whitespace-nowrap text-[#526066] max-[360px]:gap-0 max-[360px]:text-xs">
                <Link
                  href="/#problem"
                  className="rounded-md px-1.5 py-1.5 transition hover:bg-[#16262e]/5 hover:text-[#16262e] sm:px-3"
                >
                  讲题
                </Link>
                <Link
                  href="/#catalog"
                  className="rounded-md px-1.5 py-1.5 sm:px-3 transition hover:bg-[#16262e]/5 hover:text-[#16262e]"
                >
                  示范课
                </Link>
                <SettingsButton />
              </nav>
            </div>
          </header>
          <main>{children}</main>
        </LocalSettingsProvider>
      </body>
    </html>
  );
}
