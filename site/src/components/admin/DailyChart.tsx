'use client';

import { useState } from 'react';
import { BarChart, CompositeChart } from '@mantine/charts';
import '@mantine/charts/styles.css';
import { Group, Text, UnstyledButton } from '@mantine/core';

export type ChartSeries = { label: string; color: string; values: (number | null)[]; kind?: 'bar' | 'line' };

const number = (value: number) => value.toLocaleString('en-GB', { maximumFractionDigits: 1 });

/**
 * A daily chart on Mantine Charts: stacked bars per series, or bars with lines over them when any series is a line.
 * The legend is a row of buttons below the chart; clicking one hides or shows its series.
 */
export function DailyChart({ labels, series, label, unit = '' }: { labels: string[]; series: ChartSeries[]; label: string; unit?: string }) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const toggle = (name: string) => setHidden(current => {
    const next = new Set(current);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const data = labels.map((text, index) => {
    const row: Record<string, string | number | null> = { day: text };
    series.forEach(line => { row[line.label] = line.values[index] === undefined ? 0 : line.values[index]; });
    return row;
  });
  const shown = series.filter(line => !hidden.has(line.label));
  const composite = series.some(line => line.kind === 'line');
  const common = {
    h: 260,
    data,
    dataKey: 'day',
    gridAxis: 'y' as const,
    tickLine: 'none' as const,
    strokeDasharray: '3 3',
    withLegend: false,
    valueFormatter: (value: number) => (value == null ? '–' : `${number(value)}${unit}`),
    xAxisProps: { interval: labels.length > 20 ? 1 : 0, tick: { fontSize: 11 } },
    yAxisProps: { width: 36, allowDecimals: false, tick: { fontSize: 11 } },
    tooltipAnimationDuration: 120,
  };

  return <div>
    <div role="img" aria-label={label} style={{ width: '100%' }}>
      {composite
        ? <CompositeChart {...common} curveType="linear" withDots={false} maxBarWidth={18}
          series={shown.map(line => ({ name: line.label, color: line.color, type: line.kind === 'line' ? 'line' as const : 'bar' as const }))}
          lineProps={{ strokeWidth: 2.5, connectNulls: false }} />
        : <BarChart {...common} type="stacked" maxBarWidth={18}
          series={shown.map(line => ({ name: line.label, color: line.color }))} />}
    </div>
    <Group gap="md" mt={6} wrap="wrap" role="group" aria-label={`${label} legend`}>
      {series.map(line => {
        const off = hidden.has(line.label);
        return <UnstyledButton key={line.label} onClick={() => toggle(line.label)} aria-pressed={!off}
          style={{ display: 'flex', alignItems: 'center', gap: 6, opacity: off ? 0.45 : 1, minHeight: 32 }}>
          <span aria-hidden="true" style={line.kind === 'line'
            ? { width: 16, height: 3, borderRadius: 2, background: line.color, display: 'inline-block' }
            : { width: 10, height: 10, borderRadius: 3, background: line.color, display: 'inline-block' }} />
          <Text size="xs" component="span" td={off ? 'line-through' : undefined}>{line.label}</Text>
        </UnstyledButton>;
      })}
    </Group>
  </div>;
}
