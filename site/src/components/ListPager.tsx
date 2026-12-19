'use client';

import type { ReactNode } from 'react';
import { Group, Pagination, Text } from '@mantine/core';

export const PAGE_SIZE = 25;

/** Returns one page of items. Page numbers are 1-based and clamped to the last available page. */
export function paginate<T>(items: T[], page: number, size = PAGE_SIZE): { pageItems: T[]; pageCount: number; page: number } {
  const pageCount = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, page), pageCount);
  return { pageItems: items.slice((current - 1) * size, current * size), pageCount, page: current };
}

/**
 * The one pager every office list uses: "Showing 1–25 of 60" and numbered pages with Previous and Next, plus an
 * optional control such as a page-size picker. Renders nothing when everything fits on one page and there is no extra
 * control to show.
 */
export function ListPager({ label, total, page, pageCount, onPage, pageSize = PAGE_SIZE, extra }: {
  label: string;
  total: number;
  page: number;
  pageCount: number;
  onPage: (page: number) => void;
  pageSize?: number;
  extra?: ReactNode;
}) {
  if (pageCount <= 1 && !extra) return null;
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return <Group className="admin-pager" justify="space-between" mt="sm" wrap="wrap" gap="sm" aria-label={`${label} pages`} role="navigation">
    <Group gap="sm" wrap="wrap">{extra}<Text size="sm" c="dimmed">Showing {from}–{to} of {total}</Text></Group>
    {pageCount > 1 && <Pagination total={pageCount} value={page} onChange={onPage} siblings={1} boundaries={1}
      getControlProps={control => ({ 'aria-label': control === 'next' ? 'Next page' : control === 'previous' ? 'Previous page' : control === 'first' ? 'First page' : 'Last page' })} />}
  </Group>;
}
