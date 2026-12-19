'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Badge, Group, Loader, Stack, Table, Tabs, Text, Title } from '@mantine/core';
import { ArrowLeft } from 'lucide-react';
import { adminEmployees, type Employee } from '@/lib/adminApi';
import { AgreementsWorkspace } from '@/app/admin/agreements/AgreementsWorkspace';
import { isAdmin } from '@/lib/auth';
import { SpecialPayPanel } from './SpecialPayPanel';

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
      <Group justify="space-between" align="flex-end" wrap="wrap" gap="sm">
        <Stack gap={2}>
          <Title order={2} component="h1">{name}</Title>
          <Text size="sm" c="dimmed">{employee.email} · {employee.role}{employee.payRate != null ? ` · pay rate €${employee.payRate.toFixed(2)}/h` : ''}</Text>
        </Stack>
        <Badge color={employee.isActive ? 'teal.9' : 'gray.7'}>{employee.isActive ? 'Active' : 'Inactive'}</Badge>
      </Group>
      <Tabs value={section} onChange={value => { const next = (value as Section) ?? 'overview'; setSection(next); window.history.replaceState(null, '', `/admin/employees/person/?id=${id}&section=${next}`); }}>
        <Tabs.List>
          <Tabs.Tab value="overview">Overview</Tabs.Tab>
          <Tabs.Tab value="agreements">Agreements</Tabs.Tab>
          {isAdmin() && <Tabs.Tab value="pay">Pay</Tabs.Tab>}
        </Tabs.List>
        <Tabs.Panel value="overview" pt="md">
          <Table.ScrollContainer minWidth={320}>
            <Table className="admin-card-table" withTableBorder>
              <Table.Tbody>
                <Table.Tr><Table.Th w={180}>Name</Table.Th><Table.Td>{name}</Table.Td></Table.Tr>
                <Table.Tr><Table.Th>Email</Table.Th><Table.Td>{employee.email}</Table.Td></Table.Tr>
                <Table.Tr><Table.Th>Role</Table.Th><Table.Td>{employee.role}</Table.Td></Table.Tr>
                <Table.Tr><Table.Th>Business ID</Table.Th><Table.Td>{employee.businessId || 'Not set'}</Table.Td></Table.Tr>
                <Table.Tr><Table.Th>Pay rate</Table.Th><Table.Td>{employee.payRate != null ? `€${employee.payRate.toFixed(2)} per hour` : 'Not set'}</Table.Td></Table.Tr>
                <Table.Tr><Table.Th>Status</Table.Th><Table.Td>{employee.isActive ? 'Active' : 'Inactive'}</Table.Td></Table.Tr>
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <Text size="sm" c="dimmed" mt="sm">To change these details, use <Link href="/admin/employees/">Employees</Link>.</Text>
        </Tabs.Panel>
        <Tabs.Panel value="agreements" pt="md">
          {/* This employee's agreements, with the same actions as a company's. */}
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
