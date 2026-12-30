'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader } from '@mantine/core';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { adminEmployees, adminShifts, adminTenant, authorizedFetch, type Employee, type EmployeeDaySchedule } from '@/lib/adminApi';
import { calendarRequest, CalendarAccessError, type AdminShiftCalendar } from '@/lib/adminShiftCalendarApi';
import { buildDay, buildRoadGraph, locate, project, stateAt, statusText, summarize, timelineRange, zonedMidnight, zonedToday,
  type DayVisit, type Mode, type PostalTable, type RoadGraph } from '@/lib/dayMap';
import { PageHeader } from '@/components/admin/PageHeader';
import { LoadError } from '@/components/admin/LoadError';
import { DayMapScene, type Hover, type MapGeo, type SceneHandle, type ScenePerson } from './DayMapScene';
import './day-map.css';

// The Day map: each employee's day on a 3D map of Finland, by planned visit times or by the work times recorded in the
// work order calendar. It only reads data. Trips start at the first visit, since employee home addresses are not stored.

const AREAS: [string, [number, number], number][] = [
  ['All Finland', [63, 25.6], 1650], ['Helsinki region', [60.25, 24.9], 150], ['Tampere', [61.3, 23.95], 210], ['Turku', [60.36, 22.75], 210], ['Oulu', [64.98, 25.47], 110],
];
const FALLBACK_COLORS = ['#2f6fde', '#d97706', '#0f9d8a', '#b4387a', '#6d5bd0', '#0e7490', '#b45309', '#4d7c0f', '#be123c', '#475569'];
const SPEEDS = [[60, '1 min/s'], [300, '5 min/s'], [900, '15 min/s']] as const;
const MINUTE = 60_000;

type Person = ScenePerson & { visits: DayVisit[] };
type Access = 'unknown' | 'yes' | 'no';

const isDay = (value: string | null): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
const shiftDay = (day: string, count: number) => new Date(Date.parse(`${day}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

export default function DayMapPage() {
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('plan');
  const [geo, setGeo] = useState<MapGeo | null>(null);
  const [postal, setPostal] = useState<PostalTable | null>(null);
  const [schedule, setSchedule] = useState<EmployeeDaySchedule[] | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [calendar, setCalendar] = useState<AdminShiftCalendar | null>(null);
  const [access, setAccess] = useState<Access>('unknown');
  const [deniedText, setDeniedText] = useState('Actual times need work order calendar access. Ask an owner to enable it.');
  const [loadError, setLoadError] = useState('');
  const [calendarError, setCalendarError] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [area, setArea] = useState<number | null>(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300);
  const [time, setTime] = useState(0);
  const timeRef = useRef(0);
  const hoverRef = useRef<Hover>(null);
  const scene = useRef<SceneHandle>(null);
  const [now] = useState(() => Date.now());

  // Time zone and day first, then the map files once.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('date');
    adminTenant.get().catch(() => null).then(tenant => {
      const zone = tenant?.timeZoneId || 'Europe/Helsinki';
      setTimeZone(zone);
      setDate(isDay(asked) ? asked : zonedToday(zone));
    });
    authorizedFetch('/api/v1/me').then(r => r.ok ? r.json() : null).then(me => setAccess(me?.canUseShiftCalendar === true ? 'yes' : 'no')).catch(() => setAccess('no'));
    Promise.all([fetch('/day-map/finland.json').then(r => r.json()), fetch('/day-map/postal-codes.json').then(r => r.json())])
      .then(([map, codes]) => { setGeo(map); setPostal(codes); })
      .catch(() => setLoadError('The map could not be loaded.'));
  }, []);

  useEffect(() => {
    if (!date) return;
    const url = new URL(window.location.href); url.searchParams.set('date', date); window.history.replaceState(null, '', url);
    let current = true;
    setSchedule(null); setLoadError('');
    Promise.all([adminShifts.employeeSchedule(date, date), adminEmployees.list()])
      .then(([rows, people]) => {
        if (!current) return;
        if (!rows) { setLoadError('The schedule for this day could not be loaded.'); return; }
        setSchedule(rows.filter(r => String(r.localDay).startsWith(date))); setEmployees(people ?? []);
      })
      .catch(() => { if (current) setLoadError('The schedule for this day could not be loaded.'); });
    return () => { current = false; };
  }, [date, reload]);

  useEffect(() => {
    if (!date || mode !== 'actual' || access !== 'yes') { setCalendar(null); return; }
    let current = true;
    setCalendarError('');
    calendarRequest<AdminShiftCalendar>(`?date=${encodeURIComponent(date)}`)
      .then(result => { if (current) setCalendar(result); })
      .catch(failure => {
        if (!current) return;
        if (failure instanceof CalendarAccessError) { setAccess('no'); setDeniedText(failure.message); setMode('plan'); }
        else setCalendarError('Recorded work times could not be loaded.');
      });
    return () => { current = false; };
  }, [date, mode, access, reload]);

  const hm = useMemo(() => {
    const format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: timeZone ?? 'Europe/Helsinki' });
    return (ms: number) => format.format(ms);
  }, [timeZone]);
  const graph = useMemo<RoadGraph | null>(() => geo ? buildRoadGraph(geo.roads) : null, [geo]);

  // Every visit of the day, with its place and any recorded work times.
  const people = useMemo<Person[]>(() => {
    if (!schedule || !postal) return [];
    const recorded = new Map<string, { start: string | null; end: string | null }>(), byShift = new Map<string, { start: string | null; end: string | null }[]>();
    for (const occurrence of calendar?.occurrences ?? []) {
      if (occurrence.cancelled) continue;
      for (const a of occurrence.assignees) {
        const times = { start: a.actualStartUtc, end: a.actualEndUtc };
        recorded.set(`${occurrence.shiftId}|${Date.parse(occurrence.startUtc)}|${a.employeeId}`, times);
        const key = `${occurrence.shiftId}|${a.employeeId}`; byShift.set(key, [...(byShift.get(key) ?? []), times]);
      }
    }
    const names = new Map(employees.map(e => [e.id, e]));
    return schedule.map((row, index) => {
      const employee = names.get(row.employeeId);
      const visits: DayVisit[] = row.visits.map(v => {
        const start = Date.parse(v.startUtc);
        const times = recorded.get(`${v.shiftId}|${start}|${row.employeeId}`) ?? (byShift.get(`${v.shiftId}|${row.employeeId}`)?.length === 1 ? byShift.get(`${v.shiftId}|${row.employeeId}`)![0] : undefined);
        const place = locate(v.address, postal);
        return {
          key: `${v.shiftId}|${start}|${row.employeeId}`, shiftId: v.shiftId, employeeId: row.employeeId,
          companyName: v.companyName || v.shiftName, branchName: v.branchName || '', address: v.address || '',
          startMs: start, endMs: Date.parse(v.endUtc),
          actualStartMs: times?.start ? Date.parse(times.start) : null, actualEndMs: times?.end ? Date.parse(times.end) : null,
          point: place ? project(place) : null,
        };
      });
      return { id: row.employeeId, firstName: employee?.firstName || 'Employee', color: employee?.colorHex || FALLBACK_COLORS[index % FALLBACK_COLORS.length], visits, day: buildDay(visits, mode, now, graph) };
    }).filter(p => p.visits.length).sort((a, b) => a.visits[0].startMs - b.visits[0].startMs);
  }, [schedule, postal, calendar, employees, mode, now, graph]);

  const dayStart = date && timeZone ? zonedMidnight(date, timeZone) : 0;
  const range = useMemo(() => timelineRange(dayStart, people.flatMap(p => p.visits)), [dayStart, people]);
  const isToday = !!date && !!timeZone && date === zonedToday(timeZone);

  // The first visit's start, once the schedule, employees and map files have all loaded. They arrive in any order.
  const firstVisitMs = people.length ? Math.min(...people.flatMap(p => p.visits.map(v => v.startMs))) : 0;

  // A new day starts at the current time for today, otherwise half an hour before the first visit.
  useEffect(() => {
    if (!dayStart) return;
    const first = firstVisitMs || range.to;
    const start = isToday ? Math.min(Math.max(now, range.from), range.to) : Math.max(range.from, first - 30 * MINUTE);
    timeRef.current = start; setTime(start); setPlaying(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayStart, schedule, firstVisitMs]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0, last = performance.now(), shown = 0;
    const tick = (at: number) => {
      const next = Math.min(range.to, timeRef.current + (at - last) / 1000 * speed * 1000);
      last = at; timeRef.current = next;
      if (at - shown > 120 || next >= range.to) { shown = at; setTime(next); }
      if (next >= range.to) { setPlaying(false); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, range.to]);

  const seek = (ms: number) => { const t = Math.min(range.to, Math.max(range.from, ms)); timeRef.current = t; setTime(t); };
  const shown = useMemo(() => people.filter(p => !selected.size || selected.has(p.id)), [people, selected]);
  const summary = useMemo(() => summarize(shown.map(p => p.day), time, mode, now), [shown, time, mode, now]);
  const unplaced = shown.flatMap(p => p.visits.filter(v => !v.point));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
    const points = people.filter(p => next.has(p.id)).flatMap(p => p.visits.flatMap(v => v.point ? [v.point] : []));
    if (next.size && points.length) { scene.current?.fit(points); setArea(null); }
    if (!next.size) { const [, place, distance] = AREAS[0]; scene.current?.flyTo(place, distance); setArea(0); }
  };
  const clearSelection = () => { setSelected(new Set()); const [, place, distance] = AREAS[0]; scene.current?.flyTo(place, distance); setArea(0); };
  const chooseArea = (index: number) => { setSelected(new Set()); setArea(index); const [, place, distance] = AREAS[index]; scene.current?.flyTo(place, distance); };
  const chooseMode = (next: Mode) => { if (next === 'actual' && access !== 'yes') return; setMode(next); };
  useEffect(() => { setSelected(new Set()); }, [date]);

  const pct = (ms: number) => Math.min(100, Math.max(0, (ms - range.from) / Math.max(1, range.to - range.from) * 100));
  const ticks = useMemo(() => {
    const out: { at: number; label: string }[] = [];
    for (let at = range.from; at <= range.to; at += 2 * 3_600_000) out.push({ at, label: hm(at).slice(0, 2) });
    return out;
  }, [range, hm]);
  const loading = !schedule || !geo || !postal;
  const hours = summary.hours.toFixed(1);

  return (
    <div className="dm-page">
      <PageHeader title="Day map" description="Where each employee works on the day, by planned times or by recorded work times."
        actions={<>
          <Link className="dm-link" href={`/admin/day-map/visit-order/?date=${date ?? ''}${selected.size === 1 ? `&employee=${[...selected][0]}` : ''}`}>Better visit order</Link>
          <div className="dm-seg" role="group" aria-label="Times shown">
            <button type="button" aria-pressed={mode === 'plan'} onClick={() => chooseMode('plan')}>Planned</button>
            <button type="button" aria-pressed={mode === 'actual'} onClick={() => chooseMode('actual')} disabled={access !== 'yes'}
              title={access === 'no' ? deniedText : undefined}>Actual</button>
          </div>
          <div className="dm-day">
            <button type="button" aria-label="Previous day" onClick={() => date && setDate(shiftDay(date, -1))} disabled={!date}><ChevronLeft size={18} aria-hidden="true" /></button>
            <input type="date" aria-label="Day" value={date ?? ''} onChange={e => isDay(e.target.value) && setDate(e.target.value)} />
            <button type="button" aria-label="Next day" onClick={() => date && setDate(shiftDay(date, 1))} disabled={!date}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        </>} />
      {access === 'no' && mode === 'plan' && <p className="dm-access">{deniedText}</p>}
      {loadError && <LoadError title={loadError} onRetry={() => { setLoadError(''); setReload(n => n + 1); if (!geo) window.location.reload(); }} />}
      {calendarError && <LoadError title={calendarError} onRetry={() => setReload(n => n + 1)} />}

      <section className="dm-kpis" aria-label="Day summary">
        {mode === 'plan' ? <>
          <Kpi label="Visits" value={summary.visits} />
          <Kpi label="Employees" value={summary.employees} />
          <Kpi label="On the road" value={summary.driving} highlight />
          <Kpi label="Cleaning now" value={summary.cleaning} />
          <Kpi label="Visits done" value={summary.done} extra={` / ${summary.visits}`} />
        </> : <>
          <Kpi label="Visits" value={summary.visits} />
          <Kpi label="Started on time" value={summary.onTime} />
          <Kpi label="Started late" value={summary.late} extra=" 10+ min" highlight={summary.late > 0} />
          <Kpi label="No time recorded" value={summary.unrecorded} highlight={summary.unrecorded > 0} />
          <Kpi label="Hours recorded" value={hours.replace('.', ',')} extra=" h" />
        </>}
      </section>

      <div className="dm-grid">
        <div className="dm-wrap">
          {geo ? <DayMapScene ref={scene} geo={geo} people={people} mode={mode} selected={selected} timeRef={timeRef} hoverRef={hoverRef} hm={hm} onUserMove={() => setArea(null)} />
            : <div className="dm-stage dm-loading"><Loader size="sm" /></div>}
          <div className="dm-areas">
            {AREAS.map(([name], index) => <button key={name} type="button" aria-pressed={area === index} onClick={() => chooseArea(index)}>{name}</button>)}
          </div>
          {selected.size > 0 && <div className="dm-showing">Showing {people.filter(p => selected.has(p.id)).map(p => p.firstName).join(', ')}
            <button type="button" onClick={clearSelection}>Show all</button></div>}
          <div className="dm-ctrl">
            <button type="button" className="dm-play" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (!playing && time >= range.to) seek(range.from); setPlaying(!playing); }} disabled={loading}>
              {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
            </button>
            <output className="dm-clock" aria-label="Time on the map">{dayStart ? hm(time) : '--:--'}</output>
            <div className="dm-track">
              <input type="range" aria-label="Time of day" min={range.from} max={range.to} step={MINUTE} value={time || range.from} onChange={e => seek(Number(e.target.value))} disabled={loading} />
              <div className="dm-ticks" aria-hidden="true">{ticks.map(t => <span key={t.at}>{t.label}</span>)}</div>
            </div>
            <div className="dm-ctrl-right">
              {isToday && <button type="button" onClick={() => seek(Date.now())}>Now</button>}
              <select aria-label="Playback speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
                {SPEEDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
          </div>
        </div>

        <aside className="dm-side" aria-label="Employees on this day">
          <div className="dm-side-head">
            <h2>Employees</h2>
            {selected.size > 0 && <button type="button" onClick={clearSelection}>Clear ({selected.size})</button>}
          </div>
          <p className="dm-hint">Select one or more to focus the map.</p>
          {loading && !loadError && <div className="dm-empty"><Loader size="sm" /></div>}
          {!loading && !people.length && <p className="dm-empty">No visits on this day.</p>}
          <div className="dm-list">
            {people.map(p => {
              const state = stateAt(p.day, time, mode), text = statusText(p.day, state, mode, hm);
              return (
                <button key={p.id} type="button" className="dm-emp" aria-pressed={selected.has(p.id)} style={{ ['--c' as string]: p.color }}
                  onClick={() => toggle(p.id)} onMouseEnter={() => { hoverRef.current = { personId: p.id }; }} onMouseLeave={() => { hoverRef.current = null; }}>
                  <span className="dm-top">
                    <span className="dm-ck" aria-hidden="true">✓</span>
                    <span className="dm-dot" aria-hidden="true" />
                    <span className="dm-name">{p.firstName}</span>
                    <span className={`dm-badge ${text.tone}`}>{text.badge}</span>
                  </span>
                  <span className="dm-status">{text.line}</span>
                  <span className="dm-bar" aria-hidden="true">
                    {p.visits.map(v => <span key={v.key} className={mode === 'actual' ? 'pl' : ''} style={{ left: `${pct(v.startMs)}%`, width: `${pct(v.endMs) - pct(v.startMs)}%` }} />)}
                    {mode === 'actual' && p.visits.map(v => { const t = p.day.timing.get(v.key)!; return v.actualStartMs === null ? null
                      : <span key={`${v.key}-a`} className="ac" style={{ left: `${pct(t.workStart)}%`, width: `${Math.max(.6, pct(t.workEnd) - pct(t.workStart))}%` }} />; })}
                    <i style={{ left: `${pct(time)}%` }} />
                  </span>
                </button>
              );
            })}
          </div>
          {unplaced.length > 0 && <p className="dm-unplaced">{unplaced.length === 1 ? '1 visit is' : `${unplaced.length} visits are`} not on the map because the address has no known postal code: {[...new Set(unplaced.map(v => v.companyName))].join(', ')}.</p>}
        </aside>
      </div>
      <p className="dm-note">Hover over a van or building to see who and where; on a phone, tap it. Trips start at each employee’s first visit, and driving times between visits are estimated from the map. Map: Natural Earth. Postal code areas: GeoNames (CC BY 4.0).</p>
    </div>
  );
}

function Kpi({ label, value, extra, highlight }: { label: string; value: number | string; extra?: string; highlight?: boolean }) {
  return <div className={`dm-kpi${highlight ? ' hl' : ''}`}><span className="dm-kpi-label">{label}</span><span className="dm-kpi-num">{value}{extra && <em>{extra}</em>}</span></div>;
}
