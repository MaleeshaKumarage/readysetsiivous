'use client';

import { Avatar, type MantineSize } from '@mantine/core';

/** A person's initials in a soft coloured circle. Decorative: the name next to it is what is read out. */
export function PersonAvatar({ name, size = 'md' }: { name: string; size?: MantineSize | number }) {
  return <Avatar name={name} color="initials" radius="xl" size={size} aria-hidden="true" className="admin-person-avatar" />;
}

/** "employee" → "Employee": the roles as people read them. */
export const roleLabel = (role: string) => ({ admin: 'Admin', manager: 'Manager', employee: 'Employee', partner: 'Partner' } as Record<string, string>)[role] ?? role;
