'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader } from '@mantine/core';
import { adminEmployees, adminShifts, adminTenant, type Employee, type EmployeeDaySchedule, type ScheduleVisit } from '@/lib/adminApi';
import { buildRoadGraph, locate, project, route, zonedToday, type Point, type PostalTable, type RoadGraph } from '@/lib/dayMap';
import { suggestOrder, type DayPlan, type OrderStop } from '@/lib/visitOrder';
import { PageHeader } from '@/components/admin/PageHeader';
import { LoadError } from '@/components/admin/LoadError';
import type { MapGeo } from '../DayMapScene';
import '../day-map.css';
import './visit-order.css';

// Better visit order: one employee's visits on one day, in the order that drives the least from where they start.
// Apply moves the changed visits in one step on the server. Visits the calendar cannot move keep their times.

type StartFrom = 'last' | 'first';
type Stop = OrderStop & { visit: ScheduleVisit; name: string; address: string };

const isDay = (value: string | null): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
const shiftDay = (day: string, count: number) => new Date(Date.parse(`${day}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
const LOOK_BACK_DAYS = 7;
const STATUS_MOVED = 1;
const STATUS_EXTRA = 4;

/** Why a visit keeps its time in a new order; null when it may move. */
function fixedReason(visit: ScheduleVisit, now: number): string | null {
  if (visit.moveLockReason) return visit.moveLockReason;
  if (visit.isPartnerBooking) return 'Partner visit: it is changed through Partner requests';
  if ((visit.assigneeIds?.length ?? 0) > 1) return 'Shared with another employee';
  if (visit.offerPending) return 'Waiting for the employee to accept it';
  if (visit.workStatus === 'completed' || visit.workStatus === 'in-progress') return 'Work has started';
  if (Date.parse(visit.startUtc) <= now) return 'Its start time has passed';
  if (typeof visit.rosterVersion !== 'string') return 'The calendar cannot move this visit';
  return null;
}

const hoursMinutes = (minutes: number) => {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
};
const kmText = (km: number) => `${Math.round(km)} km`;

export default function VisitOrderPage() {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [startFrom, setStartFrom] = useState<StartFrom>('last');
  const [geo, setGeo] = useState<MapGeo | null>(null);
  const [postal, setPostal] = useState<PostalTable | null>(null);
  const [rows, setRows] = useState<EmployeeDaySchedule[] | null>(null);
  const [earlier, setEarlier] = useState<EmployeeDaySchedule[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [now] = useState(() => Date.now());
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState('');
  const [applyError, setApplyError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const asked = params.get('date');
    setEmployeeId(params.get('employee'));
    adminTenant.get().catch(() => null).then(tenant => {
      const zone = tenant?.timeZoneId || 'Europe/Helsinki';
      setTimeZone(zone);
      setDate(isDay(asked) ? asked : zonedToday(zone));
    });
    Promise.all([fetch('/day-map/finland.json').then(r => r.json()), fetch('/day-map/postal-codes.json').then(r => r.json())])
      .then(([map, codes]) => { setGeo(map); setPostal(codes); })
      .catch(() => setError('The map could not be loaded.'));
  }, []);

  useEffect(() => {
    if (!date) return;
    let current = true;
    setRows(null); setError('');
    Promise.all([adminShifts.employeeSchedule(date, date), adminShifts.employeeSchedule(shiftDay(date, -LOOK_BACK_DAYS), shiftDay(date, -1)), adminEmployees.list()])
      .then(([day, before, people]) => {
        if (!current) return;
        if (!day) { setError('The schedule for this day could not be loaded.'); return; }
        setRows(day.filter(r => String(r.localDay).startsWith(date) && r.visits.length));
        setEarlier(before ?? []); setEmployees(people ?? []);
      })
      .catch(() => { if (current) setError('The schedule for this day could not be loaded.'); });
    return () => { current = false; };
  }, [date, reload]);

  useEffect(() => {
    if (!date || !employeeId) return;
    const url = new URL(window.location.href);
    url.searchParams.set('date', date); url.searchParams.set('employee', employeeId);
    window.history.replaceState(null, '', url);
  }, [date, employeeId]);

  const names = useMemo(() => new Map(employees.map(e => [e.id, e.firstName || 'Employee'])), [employees]);
  const people = useMemo(() => (rows ?? []).map(r => ({ id: r.employeeId, name: names.get(r.employeeId) ?? 'Employee', count: r.visits.length }))
    .sort((a, b) => a.name.localeCompare(b.name)), [rows, names]);
  useEffect(() => {
    if (rows && people.length && !people.some(p => p.id === employeeId)) setEmployeeId(people[0].id);
  }, [rows, people, employeeId]);

  const graph = useMemo<RoadGraph | null>(() => geo ? buildRoadGraph(geo.roads) : null, [geo]);
  const hm = useMemo(() => {
    const format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone ?? 'Europe/Helsinki' });
    return (ms: number) => format.format(ms);
  }, [timeZone]);
  const dayName = useMemo(() => date ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(`${date}T12:00:00Z`)) : '', [date]);

  const place = (address: string | null | undefined): Point | null => {
    const found = postal ? locate(address, postal) : null;
    return found ? project(found) : null;
  };

  const stops = useMemo<Stop[]>(() => {
    const row = rows?.find(r => r.employeeId === employeeId);
    if (!row || !postal) return [];
    return row.visits.map((visit, index) => ({
      key: `${visit.shiftId}|${visit.startUtc}|${index}`, point: place(visit.address), visit,
      startMs: Date.parse(visit.startUtc), endMs: Date.parse(visit.endUtc), fixedReason: fixedReason(visit, now),
      name: visit.companyName || visit.shiftName, address: visit.address || '',
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, employeeId, postal, now]);

  // The last place the employee worked before this day, within the past week.
  const lastWork = useMemo(() => {
    const visits = earlier.filter(r => r.employeeId === employeeId).flatMap(r => r.visits).filter(v => place(v.address));
    const last = visits.sort((a, b) => Date.parse(b.endUtc) - Date.parse(a.endUtc))[0];
    return last ? { point: place(last.address)!, name: last.companyName || last.shiftName, when: Date.parse(last.endUtc) } : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [earlier, employeeId, postal]);

  const start = startFrom === 'last' ? lastWork?.point ?? null : null;
  const result = useMemo(() => stops.length ? suggestOrder(start, stops, graph) : null, [stops, start, graph]);
  const loading = !rows || !postal || !geo;
  const shown = result?.suggested ?? result?.current ?? null;
  const name = people.find(p => p.id === employeeId)?.name ?? '';
  const schedulerHref = `/admin/shifts/scheduler/?date=${date ?? ''}`;

  // Only the visits whose start changes are sent; the server moves them together or not at all.
  const apply = async () => {
    if (!result?.suggested || !employeeId) return;
    const moves = result.suggested.stops.filter(p => p.startMs !== p.stop.startMs).map(p => {
      const visit = (p.stop as Stop).visit;
      const manual = visit.status === STATUS_EXTRA;
      return {
        shiftId: visit.shiftId,
        id: (manual ? visit.extraExceptionId ?? visit.exceptionId : visit.exceptionId) ?? null,
        originalStartUtc: manual ? null : visit.originalStartUtc ?? visit.startUtc,
        startUtc: new Date(p.startMs).toISOString(), endUtc: new Date(p.endMs).toISOString(),
        status: manual ? STATUS_EXTRA : STATUS_MOVED, employeeId: visit.visitEmployeeId ?? null,
      };
    });
    setApplying(true); setApplyError(''); setApplied('');
    try {
      await adminShifts.reorderVisits({ employeeId, moves, reason: `Better visit order: ${result.savedMinutes} min less driving` });
      setApplied(`${moves.length} ${moves.length === 1 ? 'visit' : 'visits'} moved to the new order.`);
      setReload(n => n + 1);
    } catch (e) {
      setApplyError(e instanceof Error ? e.message : 'Could not move the visits. Please retry.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="dm-page vo-page">
      <PageHeader eyebrow={<Link href={`/admin/day-map/?date=${date ?? ''}`}>Day map</Link>} title="Better visit order"
        description="One employee's visits in the order that drives the least. Visits that cannot move keep their times."
        actions={<>
          <label className="vo-field"><span>Employee</span>
            <select value={employeeId ?? ''} onChange={e => { setEmployeeId(e.target.value); setApplied(''); setApplyError(''); }} disabled={!people.length}>
              {people.map(p => <option key={p.id} value={p.id}>{p.name} · {p.count} {p.count === 1 ? 'visit' : 'visits'}</option>)}
            </select>
          </label>
          <div className="vo-field"><span id="vo-start">Starts from</span>
            <div className="dm-seg" role="group" aria-labelledby="vo-start">
              <button type="button" aria-pressed={startFrom === 'last'} onClick={() => setStartFrom('last')}>Last workplace</button>
              <button type="button" aria-pressed={startFrom === 'first'} onClick={() => setStartFrom('first')}>First visit</button>
              <button type="button" disabled title="Home addresses are not stored yet">Home</button>
            </div>
          </div>
          <label className="vo-field"><span>Day</span>
            <input type="date" value={date ?? ''} onChange={e => { if (isDay(e.target.value)) { setDate(e.target.value); setApplied(''); setApplyError(''); } }} />
          </label>
        </>} />
      {error && <LoadError title={error} onRetry={() => { setError(''); setReload(n => n + 1); if (!geo) window.location.reload(); }} />}
      {loading && !error && <div className="vo-empty"><Loader size="sm" aria-label="Loading" /></div>}
      {!loading && !people.length && <p className="vo-empty">No visits on {dayName}.</p>}

      {!loading && result && shown && <>
        <p className="vo-start-note">
          {startFrom === 'first' ? `Driving is counted from ${name}'s first visit.`
            : lastWork ? `${name} starts from the last workplace: ${lastWork.name}, ${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: timeZone ?? 'Europe/Helsinki' }).format(lastWork.when)}.`
            : `No earlier visit for ${name} in the past week, so driving is counted from the first visit.`}
        </p>
        <section className="dm-kpis vo-kpis" aria-label="Driving summary">
          <div className="dm-kpi"><span className="dm-kpi-label">Driving in today&apos;s order</span>
            <span className="dm-kpi-num">{hoursMinutes(result.current.driveMinutes)}<em> · {kmText(result.current.km)}</em></span></div>
          {result.suggested
            ? <div className="dm-kpi hl"><span className="dm-kpi-label">In the suggested order</span>
                <span className="dm-kpi-num">{hoursMinutes(result.suggested.driveMinutes)}<em> · {result.savedMinutes} min less</em></span></div>
            : <div className="dm-kpi"><span className="dm-kpi-label">Suggested order</span><span className="dm-kpi-num vo-small">Already the shortest</span></div>}
          <div className="dm-kpi"><span className="dm-kpi-label">Last visit ends</span>
            <span className="dm-kpi-num">{hm((result.suggested ?? result.current).endMs)}
              {result.suggested && result.suggested.endMs !== result.current.endMs && <em> instead of {hm(result.current.endMs)}</em>}</span></div>
        </section>

        <div className="vo-grid">
          <OrderMap geo={geo!} graph={graph} start={start} current={result.current} suggested={result.suggested} />
          <aside className="dm-side vo-side" aria-label="Visit order">
            <div className="dm-side-head"><h2>{result.suggested ? 'Suggested order' : 'Today’s order'}</h2></div>
            {!result.suggested && <p className="dm-hint">No other order saves at least 5 minutes of driving.</p>}
            <ol className="vo-list">
              {shown.stops.map((p, index) => {
                const s = p.stop as Stop;
                const was = result.current.stops.findIndex(c => c.stop.key === s.key);
                const moved = p.startMs !== s.startMs;
                return (
                  <li key={s.key} className={`vo-item${s.fixedReason ? ' vo-fixed' : ''}`}>
                    <span className="vo-num" aria-hidden="true">{index + 1}</span>
                    <span className="vo-text">
                      <strong>{s.name}</strong>
                      <span className="vo-sub">{s.fixedReason ? `Keeps its time: ${s.fixedReason}` : `${result.suggested && was !== index ? `was ${ordinal(was + 1)} · ` : ''}${p.driveMinutes} min drive`}</span>
                      {s.address && <span className="vo-sub">{s.address}</span>}
                    </span>
                    <span className="vo-time">{moved && <s aria-label={`was ${hm(s.startMs)}`}>{hm(s.startMs)}</s>} <strong>{hm(p.startMs)}</strong></span>
                  </li>
                );
              })}
            </ol>
            {applied && <p className="vo-applied" role="status">{applied}</p>}
            {result.suggested && <div className="vo-apply">
              <p>Moves the visits to their new times in one step. If any of them cannot move, none are changed.</p>
              {applyError && <p className="vo-apply-error" role="alert">{applyError}</p>}
              <div className="vo-apply-actions">
                <button type="button" className="vo-button" onClick={apply} disabled={applying}>{applying ? 'Applying…' : 'Apply this order'}</button>
                <Link className="vo-button vo-secondary" href={schedulerHref}>Open the Scheduler</Link>
              </div>
            </div>}
          </aside>
        </div>
        <p className="dm-note">Driving times are estimates from the map&apos;s main roads and postal code areas. New times start no earlier than the day&apos;s first visit and end no later than its last.</p>
      </>}
    </div>
  );
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/** A flat map of the employee's day: today's route dashed, the suggested one solid, numbered in the suggested order. */
function OrderMap({ geo, graph, start, current, suggested }: { geo: MapGeo; graph: RoadGraph | null; start: Point | null; current: DayPlan; suggested: DayPlan | null }) {
  const W = 800, H = 520;
  const plan = suggested ?? current;
  const points = [...(start ? [start] : []), ...plan.stops.flatMap(p => p.stop.point ? [p.stop.point] : [])];
  if (!points.length) return <div className="vo-map vo-map-empty">None of these addresses has a known place on the map.</div>;
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  // Leave room for the legend along the top and a margin on the other sides.
  const TOP = 96, PAD = 40, boxW = W - 2 * PAD, boxH = H - TOP - PAD;
  const k = Math.min(boxW / Math.max(6, Math.max(...xs) - Math.min(...xs)), boxH / Math.max(6, Math.max(...ys) - Math.min(...ys)));
  const sx = (x: number) => PAD + boxW / 2 + (x - cx) * k, sy = (y: number) => TOP + boxH / 2 - (y - cy) * k;
  // Visits in the same postal code area share a point, so later ones are nudged aside to stay readable.
  const seen = new Map<string, number>();
  const nudge = plan.stops.map(p => { if (!p.stop.point) return 0; const id = `${p.stop.point.x}|${p.stop.point.y}`; const n = seen.get(id) ?? 0; seen.set(id, n + 1); return n; });
  const line = (pts: Point[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`).join('');
  const poly = (ring: [number, number][]) => `${ring.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join('')}Z`;
  const path = (stops: DayPlan['stops']) => {
    const out: Point[] = []; let at = start;
    for (const p of stops) { if (!p.stop.point) continue; if (at) out.push(...route(graph, at, p.stop.point)); else out.push(p.stop.point); at = p.stop.point; }
    return line(out);
  };
  return (
    <div className="vo-map">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={suggested ? 'Map of today’s route, dashed, and the suggested route, solid' : 'Map of today’s route'}>
        <rect width={W} height={H} fill="#cfd8ea" />
        {geo.land.map((ring, i) => <path key={`l${i}`} d={poly(ring)} fill="#f4f1ea" />)}
        {geo.lakes.map((ring, i) => <path key={`w${i}`} d={poly(ring)} fill="#cfd8ea" />)}
        {geo.roads.map((r, i) => <path key={`r${i}`} d={line(r.p.map(([x, y]) => ({ x, y })))} fill="none" stroke="#ffffff" strokeWidth={r.m ? 4 : 2} />)}
        {suggested && <path d={path(current.stops)} fill="none" stroke="#5a6383" strokeOpacity=".6" strokeWidth="3" strokeDasharray="3 7" strokeLinecap="round" data-testid="route-current" />}
        <path d={path(plan.stops)} fill="none" stroke="#14214d" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" data-testid={suggested ? 'route-suggested' : 'route-current'} />
        {start && <g><rect x={sx(start.x) - 12} y={sy(start.y) - 12} width="24" height="24" rx="7" fill="#c9a24a" stroke="#14214d" strokeWidth="2" /></g>}
        {plan.stops.map((p, i) => p.stop.point && (
          <g key={p.stop.key}>
            <circle cx={sx(p.stop.point.x) + nudge[i] * 28} cy={sy(p.stop.point.y)} r="16" fill={p.stop.fixedReason ? '#ffffff' : '#14214d'} stroke="#14214d" strokeWidth="2" />
            <text x={sx(p.stop.point.x) + nudge[i] * 28} y={sy(p.stop.point.y) + 5.5} textAnchor="middle" fontSize="16" fontWeight="700" fill={p.stop.fixedReason ? '#14214d' : '#ffffff'}>{i + 1}</text>
          </g>
        ))}
      </svg>
      <div className="vo-legend" aria-hidden="true">
        {suggested && <span><i className="dash" />Today&apos;s order</span>}
        <span><i className="solid" />{suggested ? 'Suggested order' : 'Today’s order'}</span>
        {start && <span><i className="start" />Start</span>}
        <span><i className="vo-fixed-key" />Keeps its time</span>
      </div>
    </div>
  );
}
