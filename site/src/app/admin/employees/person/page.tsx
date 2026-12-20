'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Group, Loader, Paper, Stack, Tabs, Text, Title } from '@mantine/core';
import { ArrowLeft } from 'lucide-react';
import { adminEmployees, type Employee } from '@/lib/adminApi';
import { AgreementsWorkspace } from '@/app/admin/agreements/AgreementsWorkspace';
import { isAdmin } from '@/lib/auth';
import { SpecialPayPanel } from './SpecialPayPanel';
import { PersonAvatar, roleLabel } from '@/components/admin/PersonAvatar';

// One employee's own page, opened from the Employees list: Overview (profile), Agreements (the same workspace as a company's)
// and, for admins only, Pay (profile rate and special pay).
const SECTIONS = ['overview', 'agreements', 'pay'] as const;
type Section = (typeof SECTIONS)[number];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function EmployeePersonPage() {
  const [id, setId] = useState<string | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [employee, setEmployee] = useState<Employee | null | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('section') ?? '';
    const allowed = (SECTIONS as readonly string[]).includes(requested) && (requested !== 'pay' || isAdmin());
    setSection(allowed ? (requested as Section) : 'overview');
    setId(params.get('id') ?? '');
  }, []);

  useEffect(() => {
    if (id === null) return;
    if (!GUID.test(id)) { setEmployee(null); return; }
    let live = true;
    void adminEmployees.list(true).then(list => { if (live) setEmployee(list?.find(e => e.id === id) ?? null); }).catch(() => { if (live) setEmployee(null); });
    return () => { live = false; };
  }, [id]);

  if (id === null || employee === undefined) return <Loader aria-label="Loading the employee" />;
  if (employee === null) return <Stack><Text role="alert" c="red">This employee could not be found.</Text><Link href="/admin/employees/">Back to employees</Link></Stack>;

  const name = `${employee.firstName} ${employee.lastName}`.trim() || employee.email;
  return (
    <Stack gap="md">
      <Link href="/admin/employees/" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ArrowLeft size={16} aria-hidden="true" /> Employees</Link>
      <Paper className="admin-profile-head" withBorder radius="lg" p="lg">
        <Group justify="space-between" align="center" wrap="wrap" gap="md">
          <Group gap="md" wrap="nowrap" style={{ minWidth: 0 }}>
            <PersonAvatar name={name} size={64} />
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Title order={2} component="h1">{name}</Title>
              <Text size="sm" c="dimmed">{employee.email} · {roleLabel(employee.role)}{employee.payRate != null ? ` · pay rate €${employee.payRate.toFixed(2)}/h` : ''}</Text>
            </Stack>
          </Group>
          <Badge size="lg" color={employee.isActive ? 'teal.9' : 'gray.7'}>{employee.isActive ? 'Active' : 'Inactive'}</Badge>
        </Group>
      </Paper>
      <Tabs value={section} onChange={value => { const next = (value as Section) ?? 'overview'; setSection(next); window.history.replaceState(null, '', `/admin/employees/person/?id=${id}&section=${next}`); }}>
        <Tabs.List>
          <Tabs.Tab value="overview">Overview</Tabs.Tab>
          <Tabs.Tab value="agreements">Agreements</Tabs.Tab>
          {isAdmin() && <Tabs.Tab value="pay">Pay</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="overview" pt="md">
          <Paper withBorder radius="lg" p="lg">
            <dl className="admin-facts">
              {([['Name', name], ['Email', employee.email], ['Role', roleLabel(employee.role)], ['Business ID', employee.businessId || 'Not set'],
                ['Pay rate', employee.payRate != null ? `€${employee.payRate.toFixed(2)} per hour` : 'Not set'], ['Status', employee.isActive ? 'Active' : 'Inactive']] as const)
                .map(([label, value]) => <div key={label} className="admin-fact"><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </Paper>
          <Text size="sm" c="dimmed" mt="sm">To change these details, use <Link href="/admin/employees/">Employees</Link>.</Text>
        </Tabs.Panel>
        <Tabs.Panel value="agreements" pt="md">
          {/* This employee's agreements, with the same actions as a customer's. */}
          <AgreementsWorkspace party="employee" employeeId={employee.id} embedded />
        </Tabs.Panel>
        {isAdmin() && (
          <Tabs.Panel value="pay" pt="md">
            {section === 'pay' && <SpecialPayPanel employee={employee} />}
          </Tabs.Panel>
        )}
      </Tabs>
    </Stack>
  );
}
