"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Loader2, Settings2, X } from "lucide-react";
import { getServerHttpUrl } from "@/lib/serverEndpoints";

const services = [
  { id: "openai", label: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "ark", label: "豆包 · 火山方舟", url: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-seed-2-0-lite-260428" },
  { id: "qwen", label: "千问 · 阿里云百炼", url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3-vl-plus" },
  { id: "deepseek", label: "DeepSeek", url: "https://api.deepseek.com", model: "deepseek-flash" },
  { id: "ollama", label: "Ollama · 本机", url: "http://127.0.0.1:11434/v1", model: "qwen3:8b" },
  { id: "custom", label: "自定义兼容接口", url: "", model: "" },
];

interface Profile {
  baseUrl: string;
  model: string;
  solver: string;
  qa: string;
  vision: string;
  thinking: string;
  speech: "volc" | "off" | "browser";
  configured: boolean;
  saved: boolean;
  hasKey: boolean;
  hasSpeechKey: boolean;
}

type OpenSettings = (afterSave?: () => void) => void;
const SettingsContext = createContext<{
  profile: Profile | null | undefined;
  open: OpenSettings;
}>({ profile: undefined, open: () => {} });
export const useLocalSettings = () => useContext(SettingsContext);

async function request(route = "", body?: object) {
  const res = await fetch(getServerHttpUrl() + "/api/settings" + route, {
    cache: "no-store",
    ...(body ? {
      method: "POST", headers: { "Content-Type": "application/json", "X-Physics-Local": "1" },
      body: JSON.stringify(body),
    } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请检查本地服务");
  return data as Profile;
}

export function LocalSettingsProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>();
  const [visible, setVisible] = useState(false);
  const resume = useRef<(() => void) | undefined>(undefined);
  const refresh = () => request().then(setProfile).catch(() => setProfile(null));
  useEffect(() => { void refresh(); }, []);
  const open: OpenSettings = afterSave => {
    resume.current = afterSave;
    if (!profile) void refresh();
    setVisible(true);
  };
  return (
    <SettingsContext.Provider value={{ profile, open }}>
      {children}
      {visible && (
        <SettingsDialog profile={profile} close={() => setVisible(false)} retry={refresh}
          pending={!!resume.current} saved={next => {
            setProfile(next);
            setVisible(false);
            if (next.saved && next.configured) resume.current?.();
            resume.current = undefined;
          }} />
      )}
    </SettingsContext.Provider>
  );
}

export function SettingsButton() {
  const { open, profile } = useLocalSettings();
  return (
    <button type="button" onClick={() => open()} aria-label="设置"
      title={profile?.configured ? "模型与语音设置" : "配置本机讲题服务"}
      className="ml-1 inline-flex items-center gap-1.5 rounded-md border border-[#d4dbdc] bg-white px-2.5 py-1.5 hover:border-[#1b4d7e] hover:text-[#1b4d7e]">
      <Settings2 size={16} /><span className="hidden sm:inline">设置</span>
    </button>
  );
}

type DialogProps = {
  profile: Profile | null | undefined;
  close: () => void;
  retry: () => void;
  pending: boolean;
  saved: (next: Profile) => void;
};

function SettingsDialog(props: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} onCancel={props.close} aria-labelledby="settings-title"
      className="m-auto max-h-[92dvh] w-[min(32rem,94vw)] rounded-xl bg-white text-sm text-[#16262e] shadow-2xl backdrop:bg-[#101c22]/50">
      <div className="bg-lab-grid flex items-center justify-between border-b border-[#dce1e1] bg-[#faf9f5] px-5 py-4 sm:px-6">
        <h2 id="settings-title" className="font-academic text-xl font-semibold">模型与语音设置</h2>
        <button aria-label="关闭设置" className="rounded p-1.5 hover:bg-black/5" onClick={props.close}><X size={18} /></button>
      </div>
      {props.profile ? <SettingsForm {...props} profile={props.profile} /> : (
        <div className="p-6">
          {props.profile === undefined ? "正在读取本机设置…" : (
            <>本地服务未连接，请重新启动 ChalkAI Physics。
              <button className="ml-2 text-[#1b4d7e] underline" onClick={props.retry}>重试</button>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}

const field = "mt-1.5 block w-full min-w-0 rounded-md border border-[#cdd6d8] bg-white px-3 py-2 text-sm font-normal text-[#16262e] focus:border-[#1b4d7e] focus:ring-2 focus:ring-[#1b4d7e]/15 focus:outline-none";

function SettingsForm({ profile, saved, pending }: DialogProps & { profile: Profile }) {
  const [service, setService] = useState(services.find(s => s.url === profile.baseUrl)?.id ?? "custom");
  const [draft, setDraft] = useState({ ...profile, apiKey: "", speechKey: "" });
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const change = (patch: Partial<typeof draft>) => {
    setDraft(d => ({ ...d, ...patch }));
    setNotice(undefined);
  };
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(draft.baseUrl);
  const hasKey = profile.hasKey && draft.baseUrl === profile.baseUrl;
  async function submit(action: "save" | "test" | "reset") {
    if (action === "reset" && !confirm("清除本机保存的模型和语音设置，恢复环境配置？课程和图片会保留。")) return;
    setBusy(action);
    setNotice(undefined);
    try {
      const result = await request(action === "save" ? "" : "/" + action, action === "reset" ? {} : draft);
      if (action === "test") setNotice({ ok: true, text: "主模型已响应。保存后即可使用。" });
      else saved(result);
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : "操作失败，请检查本地服务。" });
    } finally {
      setBusy("");
    }
  }
  return (
    <form onSubmit={e => { e.preventDefault(); void submit("save"); }}>
      <fieldset disabled={!!busy} className="space-y-4 px-5 py-5 sm:px-6">
        <label className="block font-medium">模型服务
          <select className={field} value={service} onChange={e => {
            const next = services.find(s => s.id === e.target.value)!;
            setService(next.id);
            change({ model: next.model, baseUrl: next.url, apiKey: "", solver: "", vision: "", qa: "", thinking: "" });
          }}>
            {services.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {(service === "custom" || service === "qwen") && (
          <label className="block font-medium">接口地址
            <input type="url" required className={field} value={draft.baseUrl} placeholder="https://…/v1"
              onChange={e => change({ baseUrl: e.target.value.trim(), apiKey: "" })} />
            {service === "qwen" && <span className="mt-1.5 block text-xs font-normal text-[#526066]">使用业务空间专属地址时，请粘贴百炼控制台中的兼容接口地址。</span>}
          </label>
        )}
        {service !== "ollama" && (
          <label className="block font-medium">API Key{local && "（选填）"}
            <input className={field} type="password" autoComplete="new-password" value={draft.apiKey}
              required={!hasKey && !local} placeholder={hasKey ? "已配置，留空保留原密钥" : "粘贴模型服务商提供的密钥"}
              onChange={e => change({ apiKey: e.target.value })} />
          </label>
        )}
        <label className="block font-medium">主模型
          <input className={field} required value={draft.model} placeholder="填写模型名称或接入点 ID"
            onChange={e => change({ model: e.target.value })} />
          {service === "ollama" && <span className="mt-1.5 block text-xs font-normal text-[#526066]">请先启动本机 Ollama，填写已下载的模型名称。</span>}
        </label>
        <label className="block font-medium">语音讲解
          <select className={field} value={draft.speech} onChange={e => change({ speech: e.target.value as Profile["speech"] })}>
            <option value="browser">浏览器朗读</option>
            <option value="volc">豆包语音 · Agent Plan</option>
            <option value="off">仅显示字幕</option>
          </select>
        </label>
        {draft.speech === "volc" && <label className="block font-medium">豆包语音密钥
          <input type="password" className={field} autoComplete="new-password" value={draft.speechKey}
            placeholder={profile.hasSpeechKey ? "已配置，留空保留原密钥" : "独立的语音服务密钥"}
            onChange={e => change({ speechKey: e.target.value })} />
        </label>}
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[#1b4d7e]">
            <ChevronDown size={15} className="-rotate-90 group-open:rotate-0" />高级设置
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {(["solver", "vision", "qa"] as const).map((key, i) =>
              <label key={key}>{["解题模型", "视觉模型", "问答模型"][i]}
                <input className={field} value={draft[key]} placeholder="使用主模型" onChange={e => change({ [key]: e.target.value })} />
              </label>)}
            <label>思考强度
              <select className={field} value={draft.thinking} onChange={e => change({ thinking: e.target.value })}>
                {["", "off", "minimal", "low", "medium", "high"].map((value, i) =>
                  <option key={value} value={value}>{["默认", "关闭", "最低", "低", "中", "高"][i]}</option>)}
              </select>
            </label>
          </div>
        </details>
        <p className="text-xs leading-relaxed text-[#526066]">
          密钥保存于本机。{!local && "题目和图片会发给所选模型服务商。"}{draft.speech === "volc" && "讲稿会发给豆包语音。"}测试会发送一条简短消息，云服务可能计费。
        </p>
        {notice && <p role="status" className={notice.ok ? "text-[#1f6f54]" : "text-[#b83b2e]"}>{notice.text}</p>}
      </fieldset>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[#dce1e1] px-5 py-4 sm:px-6">
        {profile.saved && <button type="button" disabled={!!busy} className="mr-auto text-xs text-[#526066] hover:underline" onClick={() => void submit("reset")}>恢复默认</button>}
        <button type="button" className="rounded-md border border-[#cdd6d8] px-3 py-2 hover:bg-stone-50" disabled={!!busy}
          onClick={() => void submit("test")}>{busy === "test" ? "测试中…" : "测试连接"}</button>
        <button className="inline-flex items-center gap-1.5 rounded-md bg-[#1b4d7e] px-3 py-2 font-medium text-white hover:bg-[#143c63] disabled:opacity-60" disabled={!!busy}>
          {busy === "save" ? <Loader2 className="animate-spin" size={15} /> : <Check size={15} />}
          {pending ? "保存并开始讲解" : "保存设置"}
        </button>
      </footer>
    </form>
  );
}
