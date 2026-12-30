/**
 * Draws the skeleton from grow.ts as an engraving. three.js WebGPU renderer (it
 * falls back to WebGL 2) with the shading written in TSL.
 *
 * Draws only when something moves. Every branch is one instance of one cylinder
 * and every leaf one instance of one squashed sphere, so the whole garden is a
 * handful of draw calls however many items it holds.
 */

import * as THREE from "three/webgpu";
import { clamp, dot, float, fract, max, mix, normalWorld, normalize, screenCoordinate, step, uniform, vec3 } from "three/tsl";
import type { GardenEvents, GardenHandle, GardenSnapshot } from "../../types";
import { growGarden, type Plant, type Vec } from "./grow";

const FOV = 40;
const OUTLINE = 0.007;

/** Any CSS colour (oklch included) → a three colour, by painting one pixel. */
function cssColor(value: string): THREE.Color {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return new THREE.Color(0x222222);
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/**
 * Hatching: diagonal lines that thicken as a surface turns from the light, crossed
 * in the deepest shade. On a dark page the "ink" is light, so the lines follow the
 * light instead, like chalk.
 */
function engraved(ink: THREE.Color, paper: THREE.Color, base: number, range: number, period: number) {
  const material = new THREE.MeshBasicNodeMaterial();
  const chalk = luminance(ink) > luminance(paper);
  const facing = dot(normalWorld, normalize(vec3(-0.45, 0.75, 0.5))).mul(0.5).add(0.5);
  const tone = clamp(float(base).add((chalk ? facing : facing.oneMinus()).mul(range)), 0, 1);
  const lines = step(fract(screenCoordinate.x.add(screenCoordinate.y).div(period)), tone);
  const crossed = step(fract(screenCoordinate.x.sub(screenCoordinate.y).div(period)), tone.sub(0.5));
  material.colorNode = mix(uniform(paper), uniform(ink), max(lines, crossed));
  return material;
}

interface View {
  target: THREE.Vector3;
  distance: number;
  azimuth: number;
  elevation: number;
}

export async function mount(el: HTMLElement, snapshot: GardenSnapshot, on: GardenEvents): Promise<GardenHandle> {
  const plants = growGarden(snapshot);
  const styles = getComputedStyle(el);
  const ink = cssColor(styles.color);
  // The theme's card colour. The element itself is clear, so the screen behind shows.
  const paper = cssColor(styles.getPropertyValue("--card"));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
  await renderer.init();
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:grab";
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);

  // ── Branches and leaves ────────────────────────────────────────────────────
  const segments = plants.flatMap((p) => p.segments);
  const leaves = plants.flatMap((p) => p.leaves);
  const branchGeometry = new THREE.CylinderGeometry(0.75, 1, 1, 7).translate(0, 0.5, 0);
  // A sphere pinched toward one end, so a squashed copy reads as a pointed leaf.
  const leafGeometry = new THREE.SphereGeometry(1, 10, 8).rotateX(Math.PI / 2);
  const hull = leafGeometry.getAttribute("position");
  for (let i = 0; i < hull.count; i++) {
    const narrow = 1 - 0.8 * Math.max(0, hull.getZ(i)) ** 2;
    hull.setXY(i, hull.getX(i) * narrow, hull.getY(i) * narrow);
  }
  const materials = {
    bark: engraved(ink, paper, 0.3, 0.65, 4 * dpr),
    leaf: engraved(ink, paper, 0.02, 0.6, 4 * dpr),
    line: new THREE.MeshBasicNodeMaterial({ color: ink, side: THREE.BackSide }),
    ground: new THREE.LineBasicNodeMaterial({ color: ink }),
  };

  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, count));
    mesh.count = count;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const bark = instanced(branchGeometry, materials.bark, segments.length);
  const barkLine = instanced(branchGeometry, materials.line, segments.length);
  const foliage = instanced(leafGeometry, materials.leaf, leaves.length);
  const foliageLine = instanced(leafGeometry, materials.line, leaves.length);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const face = new THREE.Vector3();
  const side = new THREE.Vector3();
  const basis = new THREE.Matrix4();

  segments.forEach((s, i) => {
    position.set(...s.from);
    axis.set(...s.to).sub(position);
    const length = axis.length();
    turn.setFromUnitVectors(UP, axis.normalize());
    bark.setMatrixAt(i, matrix.compose(position, turn, size.set(s.radius, length, s.radius)));
    barkLine.setMatrixAt(i, matrix.compose(position, turn, size.set(s.radius + OUTLINE, length, s.radius + OUTLINE)));
  });
  leaves.forEach((leaf, i) => {
    position.set(...leaf.at);
    // Long axis along the leaf's direction, flat side turned toward the front.
    axis.set(...leaf.dir).normalize();
    face.set(0, 0.3, 1).addScaledVector(axis, -face.set(0, 0.3, 1).dot(axis)).normalize();
    turn.setFromRotationMatrix(basis.makeBasis(side.crossVectors(face, axis), face, axis));
    const [w, t, l] = [leaf.size * 0.55, leaf.size * 0.14, leaf.size];
    foliage.setMatrixAt(i, matrix.compose(position, turn, size.set(w, t, l)));
    foliageLine.setMatrixAt(i, matrix.compose(position, turn, size.set(w + OUTLINE, t + OUTLINE, l + OUTLINE)));
  });
  bark.computeBoundingSphere();
  foliage.computeBoundingSphere();

  // A few horizontal strokes under each plant stand in for soil.
  const strokes: number[] = [];
  for (const plant of plants) {
    for (let i = 0; i < 18; i++) {
      const a = i * 2.39996;
      const r = plant.radius * Math.sqrt((i + 0.5) / 18);
      const [x, z] = [plant.base[0] + r * Math.cos(a), plant.base[2] + r * Math.sin(a) * 0.6];
      strokes.push(x - 0.09, -0.005, z, x + 0.09, -0.005, z);
    }
  }
  const groundGeometry = new THREE.BufferGeometry();
  groundGeometry.setAttribute("position", new THREE.Float32BufferAttribute(strokes, 3));
  scene.add(new THREE.LineSegments(groundGeometry, materials.ground));

  // ── Words over the picture ─────────────────────────────────────────────────
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden;font-size:12px";
  el.appendChild(overlay);
  const chip = `pointer-events:auto;border:1px solid var(--border);border-radius:6px;background:var(--card);color:inherit;padding:2px 8px;white-space:nowrap;cursor:pointer`;
  const make = <K extends "button" | "div">(tag: K, css: string, text = "") => {
    const node = document.createElement(tag);
    node.style.cssText = css;
    node.textContent = text;
    overlay.appendChild(node);
    return node;
  };
  // Tallest first: when labels would collide, the bigger plant keeps its name.
  const labels = [...plants].sort((a, b) => b.height - a.height).map((plant) => {
    const label = make(
      "button",
      `${chip};position:absolute;transform:translate(-50%,-100%);max-width:200px;overflow:hidden;text-overflow:ellipsis`,
      `${plant.title} · ${plant.species}`,
    );
    label.type = "button";
    label.onclick = () => frameOn(plant);
    return { label, plant, size: { w: 0, h: 0 } };
  });
  const back = make("button", `${chip};position:absolute;left:12px;top:12px;display:none`, "← All plants");
  back.type = "button";
  back.onclick = () => frameOn(null);
  const tip = make("div", `position:absolute;display:none;transform:translate(-50%,-130%);border-radius:6px;background:var(--foreground);color:var(--card);padding:2px 8px;white-space:nowrap`);
  if (plants.length === 0) {
    make("div", "position:absolute;inset:0;display:grid;place-items:center", "Nothing planted yet. Each top-level folder becomes a plant.");
  }

  // ── Camera ─────────────────────────────────────────────────────────────────
  let focused: Plant | null = null;
  let width = 1;
  let height = 1;

  const framing = (plant: Plant | null): Pick<View, "target" | "distance"> => {
    const box = new THREE.Box3();
    for (const p of plant ? [plant] : plants) {
      box.expandByPoint(position.set(p.base[0] - p.radius, 0, p.base[2] - p.radius));
      box.expandByPoint(position.set(p.base[0] + p.radius, p.height + 0.35, p.base[2] + p.radius));
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
    const extent = box.getSize(new THREE.Vector3());
    const reach = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const fit = Math.max(extent.y / 2 / reach, extent.x / 2 / (reach * camera.aspect));
    return { target: box.getCenter(new THREE.Vector3()), distance: fit * 1.12 + extent.z / 2 };
  };

  const goal: View = { ...framing(null), azimuth: 0, elevation: 0.42 };
  const view: View = { ...goal, target: goal.target.clone() };

  const frameOn = (plant: Plant | null) => {
    focused = plant;
    back.style.display = plant ? "block" : "none";
    Object.assign(goal, framing(plant), { azimuth: 0, elevation: plant ? 0.16 : 0.42 });
    schedule();
  };

  /** Ease toward the goal; true while there is still distance to cover. */
  const advance = (dt: number): boolean => {
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * 5);
    view.target.lerp(goal.target, k);
    view.distance += (goal.distance - view.distance) * k;
    view.azimuth += (goal.azimuth - view.azimuth) * k;
    view.elevation += (goal.elevation - view.elevation) * k;
    const remaining =
      view.target.distanceTo(goal.target) +
      Math.abs(goal.distance - view.distance) +
      Math.abs(goal.azimuth - view.azimuth) +
      Math.abs(goal.elevation - view.elevation);
    return remaining > 0.002;
  };

  const project = (at: Vec) => {
    position.set(...at).project(camera);
    return { x: ((position.x + 1) / 2) * width, y: ((1 - position.y) / 2) * height, visible: position.z < 1 };
  };

  let drawCalls = 0;
  let triangles = 0;
  const draw = () => {
    const flat = Math.cos(view.elevation) * view.distance;
    camera.position.set(
      view.target.x + flat * Math.sin(view.azimuth),
      view.target.y + Math.sin(view.elevation) * view.distance,
      view.target.z + flat * Math.cos(view.azimuth),
    );
    camera.lookAt(view.target);
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    drawCalls = renderer.info.render.drawCalls;
    triangles = renderer.info.render.triangles;
    const taken: { left: number; right: number; top: number; bottom: number }[] = [];
    for (const entry of labels) {
      const { label, plant, size: chipSize } = entry;
      const at = project([plant.base[0], plant.height + 0.15, plant.base[2]]);
      const wanted = at.visible && (!focused || focused === plant);
      label.style.display = wanted ? "block" : "none";
      if (!wanted) continue;
      label.style.left = `${at.x}px`;
      label.style.top = `${at.y}px`;
      chipSize.w ||= label.offsetWidth;
      chipSize.h ||= label.offsetHeight;
      const box = { left: at.x - chipSize.w / 2, right: at.x + chipSize.w / 2, top: at.y - chipSize.h, bottom: at.y };
      if (taken.some((t) => box.left < t.right && box.right > t.left && box.top < t.bottom && box.bottom > t.top)) {
        label.style.display = "none";
      } else {
        taken.push(box);
      }
    }
  };

  // ── Draw on demand ─────────────────────────────────────────────────────────
  let frame = 0;
  let last = 0;
  let paused = false;
  let motionFrames = 0;
  let motionMs = 0;
  let fps: number | null = null;

  const tick = (now: number) => {
    frame = 0;
    const elapsed = last ? now - last : 16;
    // A slow machine takes bigger steps, so a move still lasts about as long.
    const moving = advance(Math.min(elapsed, 200) / 1000);
    draw();
    if (last) {
      motionFrames += 1;
      motionMs += elapsed;
    }
    if (motionMs > 500) fps = Math.round((motionFrames * 1000) / motionMs);
    if (moving) {
      last = now;
      schedule();
      return;
    }
    last = motionFrames = motionMs = 0;
  };
  function schedule() {
    if (!frame && !paused) frame = requestAnimationFrame(tick);
  }

  const resize = () => {
    width = el.clientWidth || 1;
    height = el.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    Object.assign(goal, framing(focused));
    schedule();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  width = el.clientWidth || 1;
  height = el.clientHeight || 1;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  Object.assign(goal, framing(null));
  Object.assign(view, { distance: goal.distance, target: goal.target.clone() });
  draw();
  on.ready();

  // ── Pointer ────────────────────────────────────────────────────────────────
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const local = (event: MouseEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const pick = (at: { x: number; y: number }) => {
    pointer.set((at.x / width) * 2 - 1, 1 - (at.y / height) * 2);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects([foliage, bark], false)[0];
    if (!hit || hit.instanceId === undefined) return null;
    return hit.object === foliage
      ? { leaf: leaves[hit.instanceId], segment: null }
      : { leaf: null, segment: segments[hit.instanceId] };
  };

  let press: { x: number; y: number; moved: boolean } | null = null;
  const canvas = renderer.domElement;
  canvas.onpointerdown = (event) => {
    press = { ...local(event), moved: false };
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    const at = local(event);
    if (press) {
      const [dx, dy] = [at.x - press.x, at.y - press.y];
      if (!press.moved && Math.hypot(dx, dy) < 5) return;
      goal.azimuth -= dx * 0.006;
      goal.elevation = THREE.MathUtils.clamp(goal.elevation + dy * 0.004, 0.04, 0.9);
      press = { ...at, moved: true };
      tip.style.display = "none";
      schedule();
      return;
    }
    const hit = pick(at);
    const title = hit?.leaf?.title ?? hit?.segment?.title;
    canvas.style.cursor = title ? "pointer" : "grab";
    tip.style.display = title ? "block" : "none";
    if (title) {
      tip.textContent = title;
      tip.style.left = `${at.x}px`;
      tip.style.top = `${at.y}px`;
    }
  };
  canvas.onpointerup = (event) => {
    const clicked = press && !press.moved;
    press = null;
    if (!clicked) return;
    const hit = pick(local(event));
    if (!hit) return frameOn(null);
    const plantId = hit.leaf?.plantId ?? hit.segment?.plantId;
    // First click walks up to a plant; a click on a leaf once there opens it.
    if (hit.leaf?.noteId && focused?.id === plantId) return on.openNote(hit.leaf.noteId, hit.leaf.title);
    frameOn(plants.find((p) => p.id === plantId) ?? null);
  };
  canvas.onpointercancel = () => {
    press = null;
  };
  const wheel = (event: WheelEvent) => {
    event.preventDefault();
    goal.distance = THREE.MathUtils.clamp(goal.distance * Math.exp(event.deltaY * 0.0012), 0.8, 200);
    schedule();
  };
  canvas.addEventListener("wheel", wheel, { passive: false });

  const backend = "isWebGPUBackend" in renderer.backend ? "WebGPU" : "WebGL 2";

  return {
    pause() {
      paused = true;
      cancelAnimationFrame(frame);
      frame = last = 0;
    },
    resume() {
      paused = false;
      schedule();
    },
    stats: () => ({ drawCalls, triangles, fps, backend }),
    dispose() {
      paused = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("wheel", wheel);
      for (const mesh of [bark, barkLine, foliage, foliageLine]) mesh.dispose();
      branchGeometry.dispose();
      leafGeometry.dispose();
      groundGeometry.dispose();
      Object.values(materials).forEach((m) => m.dispose());
      renderer.dispose();
      el.replaceChildren();
    },
  };
}
