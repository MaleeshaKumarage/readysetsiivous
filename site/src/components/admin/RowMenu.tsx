'use client';

import { useId, type ReactNode } from 'react';
import Link from 'next/link';
import { ActionIcon, Loader, Menu } from '@mantine/core';
import { MoreHorizontal } from 'lucide-react';

/** One thing a row's menu can do. Destructive actions are shown in red, after the others. */
export type RowAction = {
  label: string;
  onClick?: () => void;
  /** Opens a page instead of running something. */
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  /** Shown under the label, for example why the action is disabled. */
  hint?: string;
};

/**
 * Every office table row keeps its actions behind one "⋯" button, named "Actions for <row>". The same menu on every
 * page: ordinary actions first, then a divider and the destructive ones in red. `busy` shows a spinner on the button.
 */
export function RowMenu({ label, actions, busy = false }: { label: string; actions: (RowAction | false | null | undefined)[]; busy?: boolean }) {
  const id = useId();
  const list = actions.filter(Boolean) as RowAction[];
  const normal = list.filter(action => !action.danger);
  const danger = list.filter(action => action.danger);
  if (list.length === 0) return null;
  const item = (action: RowAction) => {
    // A hint (such as why an action is unavailable) describes the item; the item's name stays its label.
    const hintId = action.hint ? `${id}-${list.indexOf(action)}-hint` : undefined;
    const props = { color: action.danger ? 'red' : undefined, disabled: action.disabled, leftSection: action.icon, 'data-danger': action.danger ? 'true' : undefined,
      'aria-label': action.hint ? action.label : undefined, 'aria-describedby': hintId };
    const body = action.hint ? <>{action.label}<div id={hintId} className="admin-row-menu-hint">{action.hint}</div></> : action.label;
    return action.href && !action.disabled
      ? <Menu.Item key={action.label} {...props} component={Link} href={action.href}>{body}</Menu.Item>
      : <Menu.Item key={action.label} {...props} onClick={action.onClick}>{body}</Menu.Item>;
  };
  return (
    <Menu position="bottom-end" withinPortal shadow="md" radius="md" width={240} transitionProps={{ transition: 'pop-top-right', duration: 120 }}>
      <Menu.Target>
        <ActionIcon variant="light" size={36} radius="md" aria-label={`Actions for ${label}`} disabled={busy} className="admin-row-menu">
          {busy ? <Loader size={14} /> : <MoreHorizontal size={18} aria-hidden="true" />}
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        {normal.map(item)}
        {normal.length > 0 && danger.length > 0 && <Menu.Divider />}
        {danger.map(item)}
      </Menu.Dropdown>
    </Menu>
  );
}
