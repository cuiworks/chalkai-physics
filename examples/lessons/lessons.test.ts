import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { validateLesson, type Vec2 } from "@chalkai-physics/dsl";
import {
  FigureRegistry,
  compileTimelinePlan,
  dot,
  dist,
  norm,
  sub,
  degToRad,
  placeLabels,
  bboxOverlaps,
  estimateTextWidthPx,
  segmentToBBoxDist,
  solveScene,
  resolveSinglePlugin,
  renderLatexToSvg,
} from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";

function makeRegistry() {
  return new FigureRegistry()
    .register(corePack)
    .register(mechanicsPack)
    .register(kinematicsPack)
    .register(electricityPack)
    .register(electromagnetismPack)
    .register(opticsPack)
    .register(thermalWavesPack);
}

describe("board-engine + all physics domain packs (M1-M5)", () => {
  it("validates all 12 sample lessons with zero errors", () => {
    const registry = makeRegistry();
    const hooks = registry.createValidationHooks();
    const dir = path.resolve(__dirname, ".");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    expect(files.length).toBe(12);

    for (const file of files) {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
      const res = validateLesson(raw, hooks);
      expect(res.errors, `${file} should have no errors`).toEqual([]);
      expect(res.valid, `${file} should be valid`).toBe(true);
    }
  });

  it("verifies mechanics constraints: normal force ⟂ incline, gravity straight down", () => {
    const registry = makeRegistry();
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "incline-static.json"), "utf-8")
    );
    const solved = solveScene(raw, registry);
    expect(solved.errors).toEqual([]);

    const slope = solved.objects.get("slope")!;
    const N = solved.objects.get("N")!;
    const mg = solved.objects.get("mg")!;
    const f = solved.objects.get("f")!;

    const slopeSurf = slope.anchors.surface;
    expect(slopeSurf.kind).toBe("line");
    const surfDir = slopeSurf.kind === "line" ? slopeSurf.dir : { x: 1, y: 0 };

    const nDir = N.geo.data.dir as Vec2;
    const mgDir = mg.geo.data.dir as Vec2;
    const fDir = f.geo.data.dir as Vec2;

    expect(Math.abs(dot(nDir, surfDir))).toBeLessThan(1e-6);
    expect(Math.abs(mgDir.x)).toBeLessThan(1e-6);
    expect(mgDir.y).toBeCloseTo(-1, 6);
    expect(dot(fDir, surfDir)).toBeCloseTo(1, 6);
  });

  it("verifies rope tangency to pulley circle", () => {
    const registry = makeRegistry();
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "pulley-connected.json"), "utf-8")
    );
    const solved = solveScene(raw, registry);
    expect(solved.errors).toEqual([]);

    const pulley = solved.objects.get("pulley")!;
    const rope = solved.objects.get("rope")!;
    const c = pulley.geo.data.center as Vec2;
    const r = pulley.geo.data.r as number;
    const start = rope.geo.data.start as Vec2;
    const end = rope.geo.data.end as Vec2;
    const t1 = rope.geo.data.t1 as Vec2;
    const t2 = rope.geo.data.t2 as Vec2;

    expect(dist(t1, c)).toBeCloseTo(r, 5);
    expect(dist(t2, c)).toBeCloseTo(r, 5);
    expect(Math.abs(dot(norm(sub(t1, c)), norm(sub(t1, start))))).toBeLessThan(1e-5);
    expect(Math.abs(dot(norm(sub(t2, c)), norm(sub(t2, end))))).toBeLessThan(1e-5);
  });

  it("verifies projectile kinematics analytical flight time & range", () => {
    const registry = makeRegistry();
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "projectile-motion.json"), "utf-8")
    );
    const solved = solveScene(raw, registry);
    expect(solved.errors).toEqual([]);

    const traj = solved.objects.get("traj")!;
    expect(traj.geo.data.flightTime).toBeCloseTo(2, 5);
    expect(traj.geo.data.physRange).toBeCloseTo(30, 5);
    expect(traj.geo.data.physMaxHeight).toBeCloseTo(20, 5);
  });

  it("verifies circular motion tangent velocity ⟂ radius & centripetal points to center", () => {
    const registry = makeRegistry();
    const solved = resolveSinglePlugin(
      "kin.circularMotion",
      { center: { x: 2, y: 2 }, r: 2, angleDeg: 40 },
      registry
    );
    expect(solved.errors).toEqual([]);
    const cm = solved.objects.get("preview")!;
    const center = cm.geo.data.center as Vec2;
    const ball = cm.geo.data.ball as Vec2;
    const tangent = cm.geo.data.tangent as Vec2;
    const radialIn = cm.geo.data.radialIn as Vec2;

    const toCenter = norm(sub(center, ball));
    expect(Math.abs(dot(tangent, toCenter))).toBeLessThan(1e-6);
    expect(dot(radialIn, toCenter)).toBeCloseTo(1, 6);
  });

  it("verifies Snell's law refraction & Total Internal Reflection detection", () => {
    const registry = makeRegistry();
    const refr = resolveSinglePlugin(
      "opt.rayDiagram",
      { incidentDeg: 45, n1: 1.0, n2: 1.5 },
      registry
    );
    expect(refr.errors).toEqual([]);
    const d1 = refr.objects.get("preview")!.geo.data;
    expect(d1.isTotalInternalReflection).toBe(false);
    // n1*sin(theta1) == n2*sin(theta2)
    expect(1.0 * Math.sin(degToRad(45))).toBeCloseTo(
      1.5 * Math.sin(degToRad(d1.refractedAngleDeg as number)),
      6
    );

    const tir = resolveSinglePlugin(
      "opt.rayDiagram",
      { incidentDeg: 60, n1: 1.5, n2: 1.0 },
      registry
    );
    expect(tir.errors).toEqual([]);
    expect(tir.objects.get("preview")!.geo.data.isTotalInternalReflection).toBe(true);
  });

  it("verifies thin-lens equation for real and virtual images", () => {
    const registry = makeRegistry();
    // u = 2f => v = 2f, m = -1 (real inverted)
    const real = resolveSinglePlugin(
      "opt.lens",
      { lensType: "convex", focalLength: 1.5, objectDist: 3.0, objectHeight: 1.0 },
      registry
    );
    expect(real.errors).toEqual([]);
    const rd = real.objects.get("preview")!.geo.data;
    expect(rd.imageDist).toBeCloseTo(3.0, 5);
    expect(rd.imageHeight).toBeCloseTo(-1.0, 5);
    expect(rd.isVirtual).toBe(false);

    // u < f => virtual upright magnified image
    const virt = resolveSinglePlugin(
      "opt.lens",
      { lensType: "convex", focalLength: 1.5, objectDist: 1.0, objectHeight: 1.0 },
      registry
    );
    expect(virt.errors).toEqual([]);
    const vd = virt.objects.get("preview")!.geo.data;
    expect(vd.imageDist).toBeCloseTo(-3.0, 5);
    expect(vd.imageHeight).toBeCloseTo(3.0, 5);
    expect(vd.isVirtual).toBe(true);
  });

  it("verifies magnetic particle deflection exit velocity ⟂ radius & Lorentz force toward O", () => {
    const registry = makeRegistry();
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "magnetic-deflection.json"), "utf-8")
    );
    const solved = solveScene(raw, registry);
    expect(solved.errors).toEqual([]);
    const p = solved.objects.get("path")!.geo.data;
    const center = p.center as Vec2;
    const entry = p.entry as Vec2;
    const exit = p.exit as Vec2;
    const toCenterDir = p.toCenterDir as Vec2;
    const exitVelDir = p.exitVelDir as Vec2;

    expect(dot(toCenterDir, norm(sub(center, entry)))).toBeCloseTo(1, 6);
    expect(Math.abs(dot(exitVelDir, norm(sub(exit, center))))).toBeLessThan(1e-6);
  });

  it("warns if senior-only forceDecompose is used in a junior lesson", () => {
    const registry = makeRegistry();
    const res = validateLesson(
      {
        id: "junior-warn",
        meta: { grade: "junior", mode: "problem", domains: ["mechanics"], knowledgePoints: [] },
        steps: [
          {
            id: "s1",
            phase: "analyze",
            say: "分解[[d]]",
            actions: [
              { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 5 } },
              { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.5 } },
              { op: "create", id: "mg", type: "mech.force", params: { on: "box", dir: "down", label: "mg", kind: "gravity" } },
              { op: "create", id: "mgD", type: "mech.forceDecompose", params: { force: "mg", axes: "slope", labels: ["a", "b"] }, cue: "d" },
            ],
          },
        ],
      },
      registry.createValidationHooks()
    );
    expect(res.valid).toBe(true);
    expect(res.warnings.some((w) => w.message.includes("mech.forceDecompose"))).toBe(true);
  });

  it("compiles timeline plan aligning action startSec to cueTimes within 2ms", () => {
    const raw = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, "incline-static.json"), "utf-8")
    );
    const plan = compileTimelinePlan(raw);
    expect(plan.totalDurationSec).toBeGreaterThan(10);

    const s3Timing = plan.timings.find((t) => t.stepId === "s3")!;
    const nAction = plan.items.find(
      (i) => i.stepId === "s3" && i.action.op === "create" && i.action.id === "N"
    )!;
    const expectedSec = (s3Timing.offsetMs + s3Timing.cueTimesMs.n) / 1000;
    expect(Math.abs(nAction.startSec - expectedSec)).toBeLessThan(0.002);
  });

  it("separates overlapping labels via placeLabels", () => {
    const placed = placeLabels(
      [
        { id: "l1", anchorScreen: { x: 300, y: 300 }, width: 50, height: 24 },
        { id: "l2", anchorScreen: { x: 302, y: 302 }, width: 50, height: 24 },
      ],
      [],
      { x: 0, y: 0, w: 800, h: 800 }
    );
    expect(bboxOverlaps(placed.get("l1")!.box, placed.get("l2")!.box)).toBe(false);
  });

  it("keeps wide CJK labels away from arrow segments and inside figure bounds", () => {
    const text = "俯视：感应电流逆时针";
    const w = estimateTextWidthPx(text, 22);
    expect(w).toBeGreaterThan(200);

    // Arrow shaft right where the right edge of the wide text would land
    const arrowSeg: [Vec2, Vec2] = [
      { x: 420, y: 320 },
      { x: 420, y: 210 },
    ];
    const bounds = { x: 40, y: 90, w: 720, h: 720 };
    const placed = placeLabels(
      [{ id: "note", anchorScreen: { x: 330, y: 220 }, width: w, height: 28 }],
      [arrowSeg],
      bounds
    );
    const box = placed.get("note")!.box;
    expect(segmentToBBoxDist(arrowSeg[0], arrowSeg[1], box)).toBeGreaterThan(0.5);
    expect(box.minX).toBeGreaterThanOrEqual(bounds.x);
    expect(box.maxX).toBeLessThanOrEqual(bounds.x + bounds.w);
    expect(box.minY).toBeGreaterThanOrEqual(bounds.y);
    expect(box.maxY).toBeLessThanOrEqual(bounds.y + bounds.h);
  });

  it("moves CJK block labels outside the box with avoidOverlap while keeping short math labels centered", () => {
    const registry = makeRegistry();
    const shortRes = resolveSinglePlugin(
      "mech.block",
      { pos: { x: 2, y: 2 }, width: 1.2, height: 0.7, label: "m" },
      registry
    );
    const shortLabel = shortRes.objects.get("preview")!.parts.find((p) => p.name === "label")!;
    expect(shortLabel.geometry.kind).toBe("latex");

    const cjkRes = resolveSinglePlugin(
      "mech.block",
      { pos: { x: 8, y: 2 }, width: 1.2, height: 0.5, label: "棒（侧视）" },
      registry
    );
    const cjkLabel = cjkRes.objects.get("preview")!.parts.find((p) => p.name === "label")!;
    expect(cjkLabel.geometry.kind).toBe("text");
    if (cjkLabel.geometry.kind === "text") {
      expect(cjkLabel.geometry.avoidOverlap).toBe(true);
      expect(cjkLabel.geometry.pos.y).toBeGreaterThan(2.25);
    }
  });

  it("renders LaTeX to inline SVG with fontCache none", () => {
    const out = renderLatexToSvg("N = mg\\cos\\theta", 1);
    expect(out.svgString).toContain("<svg");
    expect(out.innerSvg).toContain("<path");
    expect(out.widthPx).toBeGreaterThan(20);
  });

  it("verifies transverse wave same-side vibration rule for rightward & leftward waves", () => {
    const registry = makeRegistry();
    // At x = 0.35 * lambda (past crest on falling slope where dy/dx < 0):
    // rightward wave => v_y = -v * (dy/dx) > 0 (vibrating UP, +1)
    const right = resolveSinglePlugin(
      "tw.waveform",
      { width: 3.0, wavelength: 3.0, direction: "right", highlightPoint: { xFrac: 0.35, label: "P" } },
      registry
    );
    expect(right.errors).toEqual([]);
    expect(right.objects.get("preview")!.geo.data.vibDirSign).toBe(1);

    // leftward wave at same point => vibrating DOWN (-1)
    const left = resolveSinglePlugin(
      "tw.waveform",
      { width: 3.0, wavelength: 3.0, direction: "left", highlightPoint: { xFrac: 0.35, label: "P" } },
      registry
    );
    expect(left.errors).toEqual([]);
    expect(left.objects.get("preview")!.geo.data.vibDirSign).toBe(-1);
  });

  it("generates LLM promptDoc automatically filtered by grade across all packs", () => {
    const registry = makeRegistry();
    const seniorDoc = registry.promptDoc({
      packs: ["mechanics", "kinematics", "electricity", "electromagnetism", "optics"],
      grade: "senior",
    });
    const juniorDoc = registry.promptDoc({
      packs: ["mechanics", "kinematics", "electricity", "electromagnetism", "optics"],
      grade: "junior",
    });
    expect(seniorDoc).toContain("em.particlePath");
    expect(seniorDoc).toContain("elec.circuit");
    expect(seniorDoc).toContain("opt.lens");
    expect(juniorDoc).not.toContain("em.particlePath");
    expect(juniorDoc).toContain("elec.circuit");
    expect(juniorDoc).toContain("opt.lens");
  });
});
