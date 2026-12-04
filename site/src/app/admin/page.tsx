'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Sparkles, Users, Building2, CalendarClock, Receipt, CheckSquare, ChevronRight } from 'lucide-react';
import { Title, Text, Stack } from '@mantine/core';
import { DashboardStatus } from '@/components/admin/DashboardStatus';
import { LazyDashboardCharts as DashboardCharts } from '@/components/LazySections';
import { portalTheme } from '@/lib/portalTheme';
import './office.css';

const SECTIONS = [
  { title: 'Operations', description: 'Plan the work and keep service quality on track', items: [
    { href: 'shifts', title: 'Work orders', description: 'Create and assign recurring shifts across company branches.', icon: CalendarClock },
    { href: 'quality-cycle', title: 'Quality cycle', description: 'Manage quality cycles, checklists and service follow-up.', icon: CheckSquare },
  ] },
  { title: 'Customers', description: 'Move from the first conversation to an active customer', items: [
    { href: 'leads', title: 'Leads', description: 'Manage prospects, contact details and customer conversion.', icon: Users },
    { href: 'companies', title: 'Companies', description: 'Manage customer companies and branch locations.', icon: Building2 },
  ] },
  { title: 'Business administration', description: 'Keep your people, billing and service catalog up to date', items: [
    { href: 'employees', title: 'Employees', description: 'Manage staff profiles, availability, skills and certifications.', icon: Users },
    { href: 'invoices', title: 'Invoices', description: 'Preview billing, issue invoices and manage payment status.', icon: Receipt },
    { href: 'services', title: 'Services', description: 'Manage cleaning services, prices and descriptions.', icon: Sparkles },
  ] },
];

// The office works on Helsinki time, so the date under the title is today's date there.
const todayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Helsinki' });

export default function AdminDashboardPage() {
  // Set after mount: the page is prerendered, and a build-time date would be stale and mismatch on hydration.
  const [today, setToday] = useState('');
  useEffect(() => { setToday(todayFormat.format(new Date())); }, []);

  return <Stack gap="xl" style={portalTheme}>
    <header className="office-title">
      <Title order={1}>Office portal</Title>
      <Text c="dimmed" mt={4} className="office-today" aria-live="off">{today || ' '}</Text>
    </header>
    <DashboardStatus />
    <DashboardCharts />
    {SECTIONS.map(section => {
      const id = `section-${section.title.replaceAll(' ', '-').toLowerCase()}`;
      return <section key={section.title} aria-labelledby={id}>
        <Title order={2} size="h4" id={id}>{section.title}</Title>
        <Text c="dimmed" size="sm" mt={4} mb={12}>{section.description}</Text>
        {/* A quiet list of destinations: one panel, one row each, icon in the muted text colour. */}
        <ul className="office-links">
          {section.items.map(item => <li key={item.href}>
            <Link href={`/admin/${item.href}/`} className="admin-destination office-link">
              <item.icon size={18} strokeWidth={1.5} aria-hidden="true" className="office-link-icon" />
              <span className="office-link-text"><Text component="span" fw={500} className="office-link-title">{item.title}</Text>{' '}<Text component="span" size="sm" c="dimmed" className="office-link-description">{item.description}</Text></span>
              <ChevronRight size={16} aria-hidden="true" className="admin-destination-arrow" />
            </Link>
          </li>)}
        </ul>
      </section>;
    })}
  </Stack>;
}
