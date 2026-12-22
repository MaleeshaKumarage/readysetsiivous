'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type MutableRefObject } from 'react';
import type * as ThreeTypes from 'three';
import { project, stateAt, statusText, visitLine, type DayVisit, type Mode, type PersonDay, type Point } from '@/lib/dayMap';

export interface MapGeo {
  land: [number, number][][]; neigh: [number, number][][]; lakes: [number, number][][];
  roads: { m: number; p: [number, number][] }[]; towns: { n: string; x: number; y: number }[];
}
export interface ScenePerson { id: string; firstName: string; color: string; day: PersonDay }
export type Hover = { personId: string } | { visitKey: string } | null;
export interface SceneHandle { flyTo(latLon: [number, number], distance: number): void; fit(points: Point[]): void }

interface Props {
  geo: MapGeo; people: ScenePerson[]; mode: Mode; selected: Set<string>;
  timeRef: MutableRefObject<number>; hoverRef: MutableRefObject<Hover>; hm: (ms: number) => string;
  onUserMove?: () => void;
}

const LAND_HEIGHT = 2.5; // km, exaggerated so the country reads as a raised plate
const COLORS = { sea: 0xcfd8ea, land: 0xfdfbf6, side: 0xd9d2c1, neigh: 0xece8de, lake: 0xc6d1e6, road: 0x14214d, minor: 0x5a6383, wall: 0xffffff, door: 0xc9a24a, grey: 0x9aa0b5 };

type Three = typeof ThreeTypes;
type Live = {
  three: Three; scene: ThreeTypes.Scene; camera: ThreeTypes.PerspectiveCamera; controls: { target: ThreeTypes.Vector3; update(): void; dispose(): void };
  people: Map<string, { van: ThreeTypes.Group; label: HTMLDivElement; lines: ThreeTypes.Line[]; screen: ThreeTypes.Vector3 | null }>;
  sites: Map<string, { mesh: ThreeTypes.Group; roof: ThreeTypes.MeshLambertMaterial; ring: ThreeTypes.Mesh; label: HTMLDivElement; personId: string; visit: DayVisit }>;
  scaled: ThreeTypes.Object3D[]; peopleGroup: ThreeTypes.Group;
  want: { target: ThreeTypes.Vector3 | null; distance: number } | null; flying: boolean;
};

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export const DayMapScene = forwardRef<SceneHandle, Props>(function DayMapScene(props, ref) {
  const stageRef = useRef<HTMLDivElement>(null), canvasRef = useRef<HTMLCanvasElement>(null), labelsRef = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const latest = useRef(props); latest.current = props;
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(0);
  // A camera move asked for while the map is still loading waits here and runs once it is ready.
  const pending = useRef<((l: Live) => void) | null>(null);

  useImperativeHandle(ref, () => ({
    flyTo(latLon, distance) {
      const run = (l: Live) => { const p = project(latLon); l.want = { target: new l.three.Vector3(p.x, 0, -p.y), distance }; l.flying = true; };
      if (live.current) run(live.current); else pending.current = run;
    },
    fit(points) {
      if (!points.length) return;
      const run = (l: Live) => {
        const xs = points.map(p => p.x), ys = points.map(p => p.y);
        const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        l.want = { target: new l.three.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, -(Math.min(...ys) + Math.max(...ys)) / 2), distance: Math.min(1700, Math.max(60, size * 2.1)) };
        l.flying = true;
      };
      if (live.current) run(live.current); else pending.current = run;
    },
  }), []);

  // The map itself: built once.
  useEffect(() => {
    let disposed = false, frame = 0;
    const cleanups: (() => void)[] = [];
    (async () => {
      const three = await import('three');
      const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
      if (disposed || !canvasRef.current || !stageRef.current) return;
      let renderer: ThreeTypes.WebGLRenderer;
      try { renderer = new three.WebGLRenderer({ canvas: canvasRef.current, antialias: true }); }
      catch { setFailed(true); return; }
      const stage = stageRef.current, canvas = canvasRef.current, labels = labelsRef.current!;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(COLORS.sea);
      const scene = new three.Scene();
      const camera = new three.PerspectiveCamera(35, 1, 1, 20000);
      const controls = new OrbitControls(camera, canvas);
      controls.enableDamping = true; controls.maxPolarAngle = 1.25; controls.minDistance = 12; controls.maxDistance = 2600; controls.screenSpacePanning = false;
      scene.add(new three.HemisphereLight(0xffffff, 0x8890b0, 2.2));
      const sun = new three.DirectionalLight(0xffffff, 1.6); sun.position.set(-600, 900, -300); scene.add(sun);

      const H = LAND_HEIGHT;
      const lambert = (color: number) => new three.MeshLambertMaterial({ color });
      const shape = (pts: [number, number][]) => new three.Shape(pts.map(([x, y]) => new three.Vector2(x, y)));
      const extrude = (pts: [number, number][], depth: number) => { const g = new three.ExtrudeGeometry(shape(pts), { depth, bevelEnabled: false }); g.rotateX(-Math.PI / 2); return g; };
      const { geo } = latest.current;
      const landMats = [lambert(COLORS.land), lambert(COLORS.side)], neigh = lambert(COLORS.neigh), lake = lambert(COLORS.lake);
      for (const poly of geo.land) scene.add(new three.Mesh(extrude(poly, H), landMats));
      for (const poly of geo.neigh) scene.add(new three.Mesh(extrude(poly, 1.5), neigh));
      for (const poly of geo.lakes) { const g = new three.ShapeGeometry(shape(poly)); g.rotateX(-Math.PI / 2); g.translate(0, H + 0.05, 0); scene.add(new three.Mesh(g, lake)); }
      const ribbon = (lines: [number, number][][], w: number) => {
        const pos: number[] = [], idx: number[] = []; let n = 0;
        for (const pts of lines) for (let i = 1; i < pts.length; i++) {
          const [a, b] = [pts[i - 1], pts[i]], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
          pos.push(a[0] + nx, H + .1, -(a[1] + ny), a[0] - nx, H + .1, -(a[1] - ny), b[0] + nx, H + .1, -(b[1] + ny), b[0] - nx, H + .1, -(b[1] - ny));
          idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2); n += 4;
        }
        const g = new three.BufferGeometry(); g.setAttribute('position', new three.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
      };
      scene.add(new three.Mesh(ribbon(geo.roads.filter(r => r.m).map(r => r.p), .75), new three.MeshBasicMaterial({ color: COLORS.road, transparent: true, opacity: .55 })));
      scene.add(new three.Mesh(ribbon(geo.roads.filter(r => !r.m).map(r => r.p), .4), new three.MeshBasicMaterial({ color: COLORS.minor, transparent: true, opacity: .35 })));
      const towns = geo.towns.map(t => { const el = document.createElement('div'); el.className = 'dm-lb dm-town'; el.textContent = t.n; labels.appendChild(el); return { el, pos: new three.Vector3(t.x, H, -t.y) }; });

      const peopleGroup = new three.Group(); scene.add(peopleGroup);
      const start = new three.Vector3(project([63, 25.6]).x, 0, -project([63, 25.6]).y);
      controls.target.copy(start); camera.position.set(start.x - 180, 1350, start.z + 1000);
      live.current = { three, scene, camera, controls, people: new Map(), sites: new Map(), scaled: [], peopleGroup, want: null, flying: false };
      pending.current?.(live.current); pending.current = null;
      controls.addEventListener('start', () => {
        const l = live.current!; const { selected } = latest.current;
        if (selected.size !== 1) l.flying = false;
        latest.current.onUserMove?.();
      });

      const resize = () => { const w = stage.clientWidth, h = stage.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); };
      const observer = new ResizeObserver(resize); observer.observe(stage); resize();

      // Hover with a mouse, tap on a touch screen.
      const v = new three.Vector3();
      const toScreen = (pos: ThreeTypes.Vector3) => { v.copy(pos); v.project(camera); return v.z > 1 ? null : { x: (v.x + 1) / 2 * stage.clientWidth, y: (1 - v.y) / 2 * stage.clientHeight }; };
      const pick = (e: PointerEvent): Hover => {
        const l = live.current!, r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        let best: Hover = null, bestDistance = e.pointerType === 'touch' ? 36 : 24;
        for (const [personId, p] of l.people) if (p.van.visible) { const q = toScreen(p.van.position); if (q) { const d = Math.hypot(q.x - x, q.y - y); if (d < bestDistance) { bestDistance = d; best = { personId }; } } }
        if (!best) for (const [visitKey, s] of l.sites) if (s.mesh.visible) { const q = toScreen(s.mesh.position); if (q) { const d = Math.hypot(q.x - x, q.y - y); if (d < bestDistance) { bestDistance = d; best = { visitKey }; } } }
        return best;
      };
      let down: [number, number] | null = null;
      const onMove = (e: PointerEvent) => { if (e.pointerType === 'mouse') { const h = pick(e); latest.current.hoverRef.current = h; canvas.style.cursor = h ? 'pointer' : ''; } };
      const onLeave = () => { latest.current.hoverRef.current = null; };
      const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
      const onUp = (e: PointerEvent) => { if (e.pointerType !== 'mouse' && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) latest.current.hoverRef.current = pick(e); };
      canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerleave', onLeave);
      canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointerup', onUp);

      const place = (el: HTMLElement, pos: ThreeTypes.Vector3, anchor = '-50%,-100%') => {
        v.copy(pos); v.project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) { el.style.display = 'none'; return false; }
        el.style.display = ''; el.style.transform = `translate(${(v.x + 1) / 2 * stage.clientWidth}px,${(1 - v.y) / 2 * stage.clientHeight}px) translate(${anchor})`;
        return true;
      };

      const loop = (now: number) => {
        const l = live.current!, { people, mode, selected, timeRef, hoverRef, hm } = latest.current, t = timeRef.current, hover = hoverRef.current;
        const shown = (id: string) => !selected.size || selected.has(id);
        const states = new Map(people.map(p => [p.id, stateAt(p.day, t, mode)]));
        if (l.flying && l.want) {
          const followed = selected.size === 1 ? states.get([...selected][0]) : null;
          const target = followed?.pos ? new three.Vector3(followed.pos.x, 0, -followed.pos.y) : l.want.target;
          if (target) controls.target.lerp(target, .08);
          const offset = camera.position.clone().sub(controls.target), d = offset.length();
          offset.setLength(d + (l.want.distance - d) * .06); camera.position.copy(controls.target).add(offset);
          if (!followed && target && controls.target.distanceTo(target) < .5 && Math.abs(d - l.want.distance) < 1) l.flying = false;
        }
        controls.update();
        const distance = camera.position.distanceTo(controls.target), scale = Math.min(Math.max(distance * .0075, .3), 13);
        for (const o of l.scaled) o.scale.setScalar(scale);
        for (const p of people) {
          const obj = l.people.get(p.id); if (!obj) continue;
          const state = states.get(p.id)!, on = shown(p.id);
          obj.van.visible = on && (state.kind === 'drive' || state.kind === 'clean' || state.kind === 'wait');
          if (state.pos) obj.van.position.set(state.pos.x, H, -state.pos.y);
          if (state.dir && (state.dir.x || state.dir.y)) obj.van.rotation.y = Math.atan2(state.dir.x, -state.dir.y);
          p.day.legs.forEach((leg, i) => { const line = obj.lines[i]; if (!line) return; line.visible = on; (line.material as ThreeTypes.LineBasicMaterial).opacity = state.leg === leg ? .95 : t >= leg.arrive ? .12 : .3; });
          const showLabel = on && obj.van.visible && ((hover && 'personId' in hover && hover.personId === p.id) || selected.has(p.id));
          if (showLabel && place(obj.label, obj.van.position)) {
            const text = statusText(p.day, state, mode, hm);
            obj.label.classList.toggle('late', text.tone === 'late');
            obj.label.querySelector('.dm-s')!.textContent = text.line;
          } else obj.label.style.display = 'none';
        }
        for (const [key, s] of l.sites) {
          const on = shown(s.personId), timing = latest.current.people.find(p => p.id === s.personId)?.day.timing.get(key);
          s.mesh.visible = on;
          const working = !!timing && timing.rec !== 'none' && timing.rec !== 'future' && t >= timing.workStart && (t < timing.workEnd || timing.rec === 'open');
          (s.ring.material as ThreeTypes.MeshBasicMaterial).opacity = on && working ? .5 + .3 * Math.sin(now / 300) : 0;
          if (on && hover && 'visitKey' in hover && hover.visitKey === key) place(s.label, s.mesh.position); else s.label.style.display = 'none';
        }
        for (const town of towns) place(town.el, town.pos, '-50%,-50%');
        renderer.render(scene, camera);
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
      setReady(n => n + 1);
      cleanups.push(() => {
        observer.disconnect();
        canvas.removeEventListener('pointermove', onMove); canvas.removeEventListener('pointerleave', onLeave);
        canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp);
        controls.dispose(); renderer.dispose(); labels.replaceChildren(); live.current = null;
      });
    })().catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; cancelAnimationFrame(frame); cleanups.forEach(fn => fn()); };
  }, []);

  // Employees, their trips and their visits: rebuilt when the day, the mode or the data change.
  const { people, mode, hm } = props;
  useEffect(() => {
    const l = live.current; if (!l) return;
    const three = l.three, H = LAND_HEIGHT, labels = labelsRef.current!;
    l.peopleGroup.clear();
    for (const p of l.people.values()) p.label.remove();
    for (const s of l.sites.values()) s.label.remove();
    l.people.clear(); l.sites.clear(); l.scaled = [];
    const box = (w: number, h: number, d: number, m: ThreeTypes.Material, x = 0, y = 0, z = 0) => { const o = new three.Mesh(new three.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; };
    const wall = new three.MeshLambertMaterial({ color: COLORS.wall }), door = new three.MeshLambertMaterial({ color: COLORS.door });
    const dark = new three.MeshLambertMaterial({ color: 0x1b2246 }), glass = new three.MeshLambertMaterial({ color: 0x9fb3d9 });
    const wheel = new three.CylinderGeometry(.2, .2, .16, 12); wheel.rotateZ(Math.PI / 2);
    const seen = new Map<string, number>();
    for (const p of people) {
      const paint = new three.MeshLambertMaterial({ color: p.color });
      const van = new three.Group();
      van.add(box(1, 1, 1.5, wall, 0, .75, -.25), box(1.02, .22, 1.52, paint, 0, .62, -.25), box(.96, .78, .7, paint, 0, .64, .82), box(.86, .3, .04, glass, 0, .86, 1.18));
      for (const [x, z] of [[-.48, .75], [.48, .75], [-.48, -.6], [.48, -.6]]) { const m = new three.Mesh(wheel, dark); m.position.set(x, .2, z); van.add(m); }
      const shadow = new three.Mesh(new three.CircleGeometry(1.1, 20), new three.MeshBasicMaterial({ color: 0x0c1638, transparent: true, opacity: .18 }));
      shadow.rotation.x = -Math.PI / 2; shadow.position.y = .02; shadow.scale.set(.75, 1.3, 1); van.add(shadow);
      l.peopleGroup.add(van); l.scaled.push(van);
      const lines = p.day.legs.map(leg => {
        const g = new three.BufferGeometry().setFromPoints(leg.pts.map(q => new three.Vector3(q.x, H + .35, -q.y)));
        const line = new three.Line(g, new three.LineBasicMaterial({ color: p.color, transparent: true, opacity: .3 })); l.peopleGroup.add(line); return line;
      });
      const label = document.createElement('div');
      label.className = 'dm-lb dm-van'; label.style.setProperty('--c', p.color); label.style.display = 'none';
      label.innerHTML = `<i></i><span><b>${esc(p.firstName)}</b><span class="dm-s"></span></span>`;
      labels.appendChild(label);
      l.people.set(p.id, { van, label, lines, screen: null });
      for (const visit of p.day.visits) {
        if (!visit.point) continue;
        const timing = p.day.timing.get(visit.key)!;
        // Two visits at the same place sit side by side rather than inside each other.
        const spot = `${visit.point.x.toFixed(2)}_${visit.point.y.toFixed(2)}`, n = seen.get(spot) ?? 0; seen.set(spot, n + 1);
        const roof = new three.MeshLambertMaterial({ color: mode === 'actual' && (timing.rec === 'none' || timing.rec === 'future') ? COLORS.grey : p.color });
        const mesh = new three.Group();
        mesh.add(box(1.6, 1.1, 1.3, wall, 0, .55, 0), box(1.7, .14, 1.4, roof, 0, 1.16, 0), box(.36, .5, .04, door, 0, .25, .66));
        const ring = new three.Mesh(new three.RingGeometry(1.25, 1.5, 40), new three.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0 }));
        ring.rotation.x = -Math.PI / 2; ring.position.y = .03; mesh.add(ring);
        mesh.position.set(visit.point.x + n * .25, H, -visit.point.y + n * .25);
        l.peopleGroup.add(mesh); l.scaled.push(mesh);
        const { line, warn } = visitLine(visit, timing, mode, hm);
        const siteLabel = document.createElement('div');
        siteLabel.className = `dm-lb dm-site${warn ? ' warn' : ''}`; siteLabel.style.setProperty('--c', p.color); siteLabel.style.display = 'none';
        siteLabel.innerHTML = `<i></i><b>${esc(visit.companyName || visit.branchName)}</b><span class="dm-s">${esc(p.firstName)} · ${esc(line)}</span>`;
        labels.appendChild(siteLabel);
        l.sites.set(visit.key, { mesh, roof, ring, label: siteLabel, personId: p.id, visit });
      }
    }
  }, [people, mode, hm, ready]);

  return (
    <div className="dm-stage" ref={stageRef}>
      <canvas ref={canvasRef} className="dm-canvas" aria-label="3D map of Finland showing where employees work on the chosen day" role="img" />
      <div className="dm-labels" ref={labelsRef} aria-hidden="true" />
      {failed && <div className="dm-fallback">This browser can’t show the 3D map. The list shows each employee’s day.</div>}
    </div>
  );
});
