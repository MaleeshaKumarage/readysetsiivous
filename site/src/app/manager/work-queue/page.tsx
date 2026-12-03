'use client';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import { MantineProvider } from '@mantine/core';
import { AdminNotifications } from '@/components/admin/AdminNotifications';
import { adminTheme } from '@/lib/adminTheme';
import { WorkQueueWorkspace } from '@/app/admin/work-queue/WorkQueueWorkspace';

/** Managers handle partner requests and unassigned visits here, in the same Work queue administrators use, without bookings. */
export default function ManagerWorkQueuePage() {
  return <MantineProvider theme={adminTheme} forceColorScheme="light"><AdminNotifications /><WorkQueueWorkspace role="manager" /></MantineProvider>;
}
