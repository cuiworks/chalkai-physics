"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_BOARD_LAYOUT,
  type Grade,
  type Lesson,
} from "@chalkai-physics/dsl";
import {
  createBoard,
  THEMES,
  type BoardController,
  type ThemeName,
} from "@chalkai-physics/board-engine";
import { getRegistry } from "@/lib/registry";
import { ALLOW_THEME_SWITCH, INITIAL_BOARD_THEME } from "@/lib/themeConfig";

/** Helper setup objects so dependent plugins (like force / rope / forceDecompose) preview cleanly */
const SETUP_PRESETS: Record<string, Lesson["steps"][number]["actions"]> = {
  "mech.block": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6, angleLabel: "\\theta" } },
  ],
  "mech.force": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6 } },
    { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.55, label: "m" } },
  ],
  "mech.forceDecompose": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6 } },
    { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.55, label: "m" } },
    { op: "create", id: "mg", type: "mech.force", params: { on: "box", dir: "down", label: "mg", kind: "gravity", length: 2.0 } },
  ],
  "mech.forceCompose": [
    { op: "create", id: "p", type: "core.point", params: { pos: { x: 2, y: 2 } } },
    { op: "create", id: "F1", type: "mech.force", params: { on: "p", dir: "angle(20)", label: "F_1", kind: "applied", length: 2 } },
    { op: "create", id: "F2", type: "mech.force", params: { on: "p", dir: "angle(85)", label: "F_2", kind: "tension", length: 1.8 } },
  ],
  "mech.pulley": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 5 } },
  ],
  "mech.rope": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 5 } },
    { op: "create", id: "pulley", type: "mech.pulley", params: { pos: "slope.top", offset: { x: 0.25, y: 0.3 }, r: 0.36, mountTo: "slope.top" } },
    { op: "create", id: "boxA", type: "mech.block", params: { on: "slope", at: 0.52, label: "A" } },
    { op: "create", id: "boxB", type: "mech.block", params: { pos: { x: 4.95, y: 1.2 }, label: "B" } },
  ],
  "mech.spring": [
    { op: "create", id: "ceil", type: "mech.ceiling", params: { origin: { x: 0.5, y: 5 }, length: 4 } },
  ],
  "mech.motionArrow": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6 } },
    { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.6, label: "m" } },
  ],
  "mech.cart": [
    { op: "create", id: "ground", type: "mech.ground", params: { origin: { x: 0, y: 0 }, length: 7 } },
  ],
  "core.axes": [
    { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6 } },
    { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.55, label: "m" } },
  ],
  "core.dimension": [
    { op: "create", id: "lever", type: "mech.lever", params: { leftLength: 3, rightLength: 1.6, pivotLabel: "O", leftLabel: "A", rightLabel: "B" } },
  ],
  "kin.strobe": [
    { op: "create", id: "traj", type: "kin.trajectory", params: { origin: { x: 0, y: 20 }, v0: 15, angleDeg: 0, g: 10, heightLabel: "h", rangeLabel: "x" } },
  ],
  "kin.velocityVector": [
    { op: "create", id: "traj", type: "kin.trajectory", params: { origin: { x: 0, y: 20 }, v0: 15, angleDeg: 0, g: 10 } },
  ],
  "em.particlePath": [
    { op: "create", id: "Bfield", type: "em.uniformField", params: { origin: { x: 0, y: 0 }, width: 5, height: 4, kind: "B_in", label: "B" } },
  ],
};

export default function DevFiguresPage() {
  const registry = useMemo(() => getRegistry(), []);
  const plugins = useMemo(() => registry.list(), [registry]);

  const [selectedType, setSelectedType] = useState("mech.incline");
  const selectedPlugin = useMemo(
    () => plugins.find((p) => p.type === selectedType) ?? plugins[0],
    [plugins, selectedType]
  );

  const [paramsJson, setParamsJson] = useState(() =>
    JSON.stringify((selectedPlugin.doc.example as { params?: unknown }).params ?? {}, null, 2)
  );
  const [theme, setTheme] = useState<ThemeName>(INITIAL_BOARD_THEME);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"preview" | "promptDoc">("preview");
  const [docGrade, setDocGrade] = useState<Grade>("senior");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<BoardController | null>(null);

  useEffect(() => {
    setParamsJson(
      JSON.stringify((selectedPlugin.doc.example as { params?: unknown }).params ?? {}, null, 2)
    );
    setError(null);
  }, [selectedPlugin]);

  useEffect(() => {
    if (!containerRef.current || tab !== "preview") return;
    const board = createBoard(containerRef.current, { registry, theme });
    boardRef.current = board;
    return () => {
      board.destroy();
      boardRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    const board = boardRef.current;
    if (!board || tab !== "preview") return;
    board.setTheme(theme);

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(paramsJson);
    } catch (e) {
      setError(`JSON 格式错误：${e instanceof Error ? e.message : String(e)}`);
      return;
    }

    const check = selectedPlugin.params.safeParse(parsed);
    if (!check.success) {
      setError(check.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("；"));
      return;
    }
    setError(null);

    const setup = SETUP_PRESETS[selectedPlugin.type] ?? [];
    const targetId = String((selectedPlugin.doc.example as { id?: string }).id ?? "target");
    const previewLesson: Lesson = {
      id: `preview-${selectedPlugin.type}`,
      title: `图元预览 · ${selectedPlugin.type}`,
      meta: {
        grade: "senior",
        studentLevel: "standard",
        mode: "concept",
        domains: [selectedPlugin.pack],
        knowledgePoints: [],
      },
      board: {
        ...DEFAULT_BOARD_LAYOUT,
        regions: {
          title: { x: 0, y: 0, w: 1, h: 0.09 },
          figure: { x: 0, y: 0.09, w: 1, h: 0.91 },
          derivation: { x: 0.99, y: 0.09, w: 0.01, h: 0.91 },
        },
      },
      steps: [
        {
          id: "p1",
          phase: "model",
          say: "预览图元[[c1]]",
          actions: [
            ...setup,
            { op: "create", id: targetId, type: selectedPlugin.type, params: parsed, cue: "c1" },
          ],
        },
      ],
    };

    const plan = board.load(previewLesson);
    board.seek(plan.totalDurationSec);
  }, [paramsJson, selectedPlugin, theme, tab]);

  const promptMarkdown = useMemo(
    () =>
      registry.promptDoc({
        packs: [
          "core",
          "mechanics",
          "kinematics",
          "electricity",
          "electromagnetism",
          "optics",
          "thermal-waves",
        ],
        grade: docGrade,
      }),
    [registry, docGrade]
  );

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">图元插件调试台</h1>
          <p className="text-xs text-slate-500">
            所有已注册的物理图元：调参实时预览，或查看自动生成给大模型的 Prompt 文档
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs">
            <button
              onClick={() => setTab("preview")}
              className={`rounded-md px-3 py-1 font-medium ${
                tab === "preview" ? "bg-blue-600 text-white" : "text-slate-600"
              }`}
            >
              实时预览
            </button>
            <button
              onClick={() => setTab("promptDoc")}
              className={`rounded-md px-3 py-1 font-medium ${
                tab === "promptDoc" ? "bg-blue-600 text-white" : "text-slate-600"
              }`}
            >
              LLM 提示词文档
            </button>
          </div>
          {ALLOW_THEME_SWITCH && (
            <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs">
              {(Object.keys(THEMES) as ThemeName[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    theme === t ? "bg-slate-900 text-white" : "text-slate-600"
                  }`}
                >
                  {THEMES[t].label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {tab === "preview" ? (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Plugin List */}
          <aside className="max-h-[75vh] overflow-y-auto rounded-2xl border border-stone-200 bg-white p-3 lg:col-span-3">
            {[
              { key: "mechanics", label: "力学包 (mechanics)" },
              { key: "kinematics", label: "运动学包 (kinematics)" },
              { key: "electricity", label: "电路包 (electricity)" },
              { key: "electromagnetism", label: "电磁学包 (electromagnetism)" },
              { key: "optics", label: "光学包 (optics)" },
              { key: "thermal-waves", label: "热学与波 (thermal-waves)" },
              { key: "core", label: "基础原语 (core)" },
            ].map(({ key: pack, label }) => (
              <div key={pack} className="mb-4 last:mb-0">
                <div className="mb-1.5 px-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                  {label}
                </div>
                <div className="space-y-1">
                  {plugins
                    .filter((p) => p.pack === pack)
                    .map((p) => (
                      <button
                        key={p.type}
                        onClick={() => setSelectedType(p.type)}
                        className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition ${
                          p.type === selectedPlugin.type
                            ? "bg-blue-50 text-blue-700"
                            : "text-slate-700 hover:bg-stone-50"
                        }`}
                      >
                        <span className="font-mono">{p.type}</span>
                        <span className="text-[10px] text-slate-400">
                          {p.grade.length === 1 ? "高中" : "初/高"}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </aside>

          {/* Canvas & JSON Editor */}
          <div className="space-y-4 lg:col-span-9">
            <div className="overflow-hidden rounded-2xl border border-stone-300 bg-white shadow-sm">
              <div ref={containerRef} className="aspect-video w-full" />
            </div>

            <div className="grid gap-4 rounded-2xl border border-stone-200 bg-white p-4 md:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">params (实时编辑 JSON)</span>
                  <button
                    onClick={() => {
                      const board = boardRef.current;
                      if (!board) return;
                      board.seek(0);
                      board.play();
                    }}
                    className="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
                  >
                    重播笔画动画
                  </button>
                </div>
                <textarea
                  value={paramsJson}
                  onChange={(e) => setParamsJson(e.target.value)}
                  rows={9}
                  spellCheck={false}
                  className="w-full rounded-xl border border-stone-200 bg-slate-900 p-3 font-mono text-xs text-slate-100 outline-none focus:border-blue-500"
                />
                {error && <p className="mt-2 text-xs font-medium text-red-600">{error}</p>}
              </div>

              <div className="space-y-3 text-xs text-slate-600">
                <div>
                  <span className="font-bold text-slate-800">说明：</span>
                  {selectedPlugin.doc.summary}
                </div>
                {selectedPlugin.doc.notes && (
                  <div className="rounded-lg bg-amber-50 p-2.5 text-amber-900">
                    <strong>给 AI 的注意事项：</strong>
                    {selectedPlugin.doc.notes}
                  </div>
                )}
                <div>
                  <div className="mb-1 font-bold text-slate-800">可用锚点：</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(selectedPlugin.doc.anchors).map(([k, v]) => (
                      <span key={k} className="rounded-md bg-stone-100 px-2 py-0.5">
                        <code className="font-semibold text-slate-900">{k}</code>：{v}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-800">
              registry.promptDoc({`{ packs: ["core", "mechanics"], grade: "${docGrade}" }`})
            </span>
            <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
              <button
                onClick={() => setDocGrade("junior")}
                className={`rounded-md px-3 py-1 font-medium ${
                  docGrade === "junior" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
                }`}
              >
                初中（过滤高中专属图元）
              </button>
              <button
                onClick={() => setDocGrade("senior")}
                className={`rounded-md px-3 py-1 font-medium ${
                  docGrade === "senior" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
                }`}
              >
                高中（全部图元）
              </button>
            </div>
          </div>
          <pre className="max-h-[70vh] overflow-auto rounded-xl bg-slate-900 p-4 text-xs leading-relaxed text-slate-100">
            {promptMarkdown}
          </pre>
        </div>
      )}
    </div>
  );
}
