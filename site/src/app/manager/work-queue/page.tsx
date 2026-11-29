'use client';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { adminTheme } from '@/lib/adminTheme';
import { WorkQueueWorkspace } from '@/app/admin/work-queue/WorkQueueWorkspace';

/** Managers handle partner requests and unassigned visits here, in the same Work queue administrators use, without bookings. */
export default function ManagerWorkQueuePage() {
  return <MantineProvider theme={adminTheme} forceColorScheme="light"><Notifications position="top-right" /><WorkQueueWorkspace role="manager" /></MantineProvider>;
}
