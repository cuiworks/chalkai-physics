"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Loader2, Settings2, X } from "lucide-react";
import { getServerHttpUrl } from "@/lib/serverEndpoints";

const services = [
  { id: "openai", label: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-4o-mini", help: "https://help.openai.com/en/articles/4936850-where-do-i-find-my-openai-api-key" },
  { id: "ark", label: "豆包 · 火山方舟", url: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-seed-2-0-lite-260428", help: "https://docs.volcengine.com/docs/ark/api-key?lang=zh" },
  { id: "qwen", label: "千问 · 阿里云百炼", url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3-vl-plus", help: "https://help.aliyun.com/zh/model-studio/get-api-key" },
  { id: "deepseek", label: "DeepSeek", url: "https://api.deepseek.com", model: "deepseek-flash", help: "https://api-docs.deepseek.com/zh-cn/" },
  { id: "ollama", label: "Ollama · 本机", url: "http://127.0.0.1:11434/v1", model: "" },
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

type PendingAction = {
  action: "开始讲解" | "提问" | "重新讲解" | "重试";
  resume: () => void;
};
type OpenSettings = (pending?: PendingAction) => void;
const SettingsContext = createContext<{
  profile: Profile | null | undefined;
  open: OpenSettings;
}>({ profile: undefined, open: () => {} });
export const useLocalSettings = () => useContext(SettingsContext);

async function request<T = Profile>(route = "", body?: object) {
  const res = await fetch(getServerHttpUrl() + "/api/settings" + route, {
    cache: "no-store",
    ...(body ? {
      method: "POST", headers: { "Content-Type": "application/json", "X-Physics-Local": "1" },
      body: JSON.stringify(body),
    } : {}),
  }).catch(() => { throw new Error("无法连接本地服务，请检查启动窗口后重试。"); });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请检查本地服务");
  return data as T;
}

export function LocalSettingsProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>();
  const [dialog, setDialog] = useState<{ pending?: PendingAction }>();
  const currentDialog = useRef<typeof dialog>(undefined);
  const refresh = () => request().then(setProfile).catch(() => setProfile(null));
  useEffect(() => { void refresh(); }, []);
  const open: OpenSettings = pending => {
    if (!profile) void refresh();
    currentDialog.current = { pending };
    setDialog(currentDialog.current);
  };
  const close = () => {
    currentDialog.current = undefined;
    setDialog(undefined);
  };
  return (
    <SettingsContext.Provider value={{ profile, open }}>
      {children}
      {dialog && (
        <SettingsDialog profile={profile} close={close} retry={refresh}
          pending={dialog.pending?.action} saved={next => {
            setProfile(next);
            // A late response must never submit a question after the user closed the dialog.
            if (currentDialog.current !== dialog) return;
            close();
            if (next.saved && next.configured) dialog.pending?.resume();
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
  pending?: PendingAction["action"];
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
        <h2 id="settings-title" className="font-academic text-xl font-semibold">{props.profile?.configured ? "模型与语音设置" : "连接 AI"}</h2>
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
  const [ollama, setOllama] = useState<{ models: string[]; error?: string }>();
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [manualModel, setManualModel] = useState(false);
  const preset = services.find(s => s.id === service)!;
  const isPreset = service !== "custom" && service !== "ollama";

  useEffect(() => {
    if (service !== "ollama") return;
    let active = true;
    setOllama(undefined);
    request<{ models: string[] }>("/ollama", {}).then(({ models }) => {
      if (!active) return;
      setOllama({ models });
      if (models.length === 1) {
        setDraft(d => d.model ? d : { ...d, model: models[0] });
      }
    }).catch(error => {
      if (active) setOllama({ models: [], error: error.message });
    });
    return () => { active = false; };
  }, [service, refreshIndex]);

  const change = (patch: Partial<typeof draft>) => {
    setDraft(d => ({ ...d, ...patch }));
    setNotice(undefined);
  };
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(draft.baseUrl);
  const hasKey = profile.hasKey && draft.baseUrl === profile.baseUrl;
  const modelInput = (
    <label className="block font-medium">主模型
      <input className={field} required value={draft.model} placeholder="填写模型名称或接入点 ID"
        onChange={e => change({ model: e.target.value })} />
    </label>
  );
  const endpointInput = (
    <label className="block font-medium">接口地址
      <input type="url" required className={field} value={draft.baseUrl} placeholder="https://…/v1"
        onChange={e => change({ baseUrl: e.target.value.trim(), apiKey: "" })} />
      {service === "qwen" && <span className="mt-1.5 block text-xs font-normal text-[#526066]">可粘贴百炼控制台的业务空间专属地址。</span>}
    </label>
  );
  async function submit(action: "save" | "test" | "reset") {
    if (action === "reset" && !confirm("清除本机保存的模型和语音设置，恢复环境配置？课程和图片会保留。")) return;
    setBusy(action);
    setNotice(undefined);
    try {
      if (action === "test") {
        await request("/test", draft);
        setNotice({ ok: true, text: "主模型已响应。保存后即可使用。" });
      } else {
        saved(await request(action === "reset" ? "/reset" : "", action === "reset" ? {} : draft));
      }
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : "操作失败，请检查本地服务。" });
    } finally {
      setBusy("");
    }
  }
  return (
    <form onSubmit={e => { e.preventDefault(); void submit("save"); }}
      onInvalidCapture={e => {
        const details = (e.target as HTMLElement).closest("details");
        if (details) details.open = true;
      }}>
      <fieldset disabled={!!busy} className="min-w-0 space-y-4 px-5 py-5 sm:px-6">
        {!profile.configured && (
          <p className="leading-relaxed text-[#526066]">
            {pending ? `连接后就能${pending}，关闭窗口会保留当前内容。` : "讲自己的题和追问时才需要连接 AI。看示范课可以直接关闭此窗口。"}
          </p>
        )}
        <label className="block font-medium">模型服务
          <select className={field} value={service} onChange={e => {
            const next = services.find(s => s.id === e.target.value)!;
            setService(next.id);
            setManualModel(false);
            setOllama(undefined);
            change({ model: next.model, baseUrl: next.url, apiKey: "", solver: "", vision: "", qa: "", thinking: "" });
          }}>
            {services.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {service === "custom" && endpointInput}
        {service === "ollama" ? (
          <div className="space-y-2">
            {ollama?.models.length && !manualModel ? (
              <label className="block font-medium">本机模型
                <select className={field} required value={draft.model} onChange={e => change({ model: e.target.value })}>
                  <option value="">选择一个已安装的模型</option>
                  {draft.model && !ollama.models.includes(draft.model) && <option value={draft.model}>{draft.model}（未检测到）</option>}
                  {ollama.models.map(name => <option key={name}>{name}</option>)}
                </select>
              </label>
            ) : modelInput}
            <div className="flex flex-wrap gap-2 text-xs leading-relaxed">
              <span role="status" className="text-[#526066]">
                {!ollama ? "正在查找本机模型…" : ollama.error ?? (ollama.models.length
                  ? "无需密钥。图片题请选择支持看图的模型。"
                  : "还没有模型。请在 Ollama 下载模型后刷新列表。")}
              </span>
              <button className="text-[#1b4d7e] hover:underline" disabled={!ollama} type="button"
                onClick={() => setRefreshIndex(n => n + 1)}>刷新列表</button>
              {!!ollama?.models.length && <button className="text-[#1b4d7e] hover:underline" type="button"
                onClick={() => setManualModel(!manualModel)}>{manualModel ? "从列表选择" : "手动填写"}</button>}
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="model-key" className="font-medium">密钥（API Key）{local && "选填"}</label>
              {preset.help && <a href={preset.help} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-[#1b4d7e] hover:underline">
                如何获取密钥 <ExternalLink size={13} />
              </a>}
            </div>
            <input id="model-key" className={field} type="password" autoComplete="new-password" value={draft.apiKey}
              required={!hasKey && !local} placeholder={hasKey ? "已配置，留空保留原密钥" : "粘贴服务商提供的密钥"}
              onChange={e => change({ apiKey: e.target.value })} />
          </div>
        )}
        {service === "custom" && modelInput}
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[#1b4d7e]">
            <ChevronDown size={15} className="shrink-0 -rotate-90 group-open:rotate-0" />
            <span className="shrink-0">高级设置</span>
            <span className="ml-1 truncate text-xs text-[#526066]">
              {isPreset && draft.model + " · "}
              {{ browser: "浏览器朗读", volc: "豆包语音", off: "仅显示字幕" }[draft.speech]}
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            {service === "qwen" && endpointInput}
            {isPreset && modelInput}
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
          </div>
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
          {service !== "ollama" && "密钥以明文保存在本机。"}{!local && "题目和图片会发给所选服务商。"}{draft.speech === "volc" && "讲稿会发给豆包语音。"}测试连接会发送一条短消息，云服务可能计费。
        </p>
        {notice && <p role="status" className={notice.ok ? "text-[#1f6f54]" : "text-[#b83b2e]"}>{notice.text}</p>}
      </fieldset>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[#dce1e1] px-5 py-4 sm:px-6">
        {profile.saved && <button type="button" disabled={!!busy} className="mr-auto text-xs text-[#526066] hover:underline" onClick={() => void submit("reset")}>恢复默认</button>}
        <button type="button" className="rounded-md border border-[#cdd6d8] px-3 py-2 hover:bg-stone-50" disabled={!!busy}
          onClick={e => { if (e.currentTarget.form?.reportValidity()) void submit("test"); }}>{busy === "test" ? "测试中…" : "测试连接"}</button>
        <button className="inline-flex items-center gap-1.5 rounded-md bg-[#1b4d7e] px-3 py-2 font-medium text-white hover:bg-[#143c63] disabled:opacity-60" disabled={!!busy}>
          {busy === "save" ? <Loader2 className="animate-spin" size={15} /> : <Check size={15} />}
          {pending ? `保存并${pending}` : "保存设置"}
        </button>
      </footer>
    </form>
  );
}
