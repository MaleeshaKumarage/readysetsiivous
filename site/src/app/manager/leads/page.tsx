'use client';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import { MantineProvider } from '@mantine/core';
import { ToastHost } from '@/components/ToastHost';
import { adminTheme } from '@/lib/adminTheme';
import { ManagerLeadsWorkspace } from '@/components/leads/ManagerLeadsWorkspace';
export default function ManagerLeadsPage() { return <MantineProvider theme={adminTheme} forceColorScheme="light"><ToastHost /><ManagerLeadsWorkspace /></MantineProvider>; }
