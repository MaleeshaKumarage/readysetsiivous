'use client';

import { showError } from '@/lib/toast';
import { useEffect, useState } from 'react';
import { ThemeIcon, Button, Table, Modal, TextInput, Textarea, Group, Stack, Text, Loader, Badge, NumberInput } from '@mantine/core';
import { Plus } from 'lucide-react';
import { serviceFieldsFromForm } from '@/lib/serviceFields';
import { adminServices } from '@/lib/adminApi';
import { setServiceActivity } from '@/lib/serviceLifecycleApi';
import { LifecycleTabs, inLifecycle, type LifecycleStatus } from '@/components/LifecycleTabs';
import { KeyRequestFee } from '@/components/admin/KeyRequestFee';
import { useErrorToast } from '../../../lib/useErrorToast';
import { EmptyState } from '@/components/admin/EmptyState';
import { PageHeader } from '@/components/admin/PageHeader';
import { confirmAction } from '@/components/admin/ConfirmDialog';
import { RowMenu } from '@/components/admin/RowMenu';
import { serviceIcon } from '@/lib/icons';

type ServiceRowLocal = { id: string; slug: string; category: string; name: { values: Record<string, string> }; description: { values: Record<string, string> }; additionalInfo: { values: Record<string, string> } | null; icon: string; imageUrl?: string | null; currency?: string; durationMinutes: number; priceNet: number; vatRatePercent: number; isActive: boolean; isFeatured: boolean; sortOrder: number };

const EMPTY = { slug: '', nameFi: '', nameEn: '', nameSv: '', descFi: '', descEn: '', descSv: '', priceNet: '', vatRatePercent: '', durationMinutes: '', category: 'cleaning' };

export default function ServicesAdminPage() {
  const [services, setServices] = useState<ServiceRowLocal[]>([]);
  const [status, setStatus] = useState<LifecycleStatus>('active');
  const visibleServices = services.filter(service => inLifecycle(service, status));
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingIsActive, setEditingIsActive] = useState(true);
  const [editingRecord, setEditingRecord] = useState<ServiceRowLocal | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [activityError, setActivityError] = useState('');
  useErrorToast(activityError);
  const [activityBusy, setActivityBusy] = useState<string | null>(null);

  const load = () => adminServices.list(true).then((r) => { if (r) setServices(r as ServiceRowLocal[]); setLoading(false); });
  useEffect(() => { load(); }, []);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const openAdd = () => {
    setEditingId(null);
    setEditingRecord(null);
    setEditingIsActive(true);
    setForm(EMPTY);
    setError('');
    setModalOpen(true);
  };

  const openEdit = (s: ServiceRowLocal) => {
    setEditingId(s.id);
    setEditingRecord(s);
    setEditingIsActive(s.isActive);
    setForm({
      slug: s.slug,
      nameFi: s.name?.values?.fi ?? '',
      nameEn: s.name?.values?.en ?? '',
      nameSv: s.name?.values?.sv ?? '',
      descFi: s.description?.values?.fi ?? '',
      descEn: s.description?.values?.en ?? '',
      descSv: s.description?.values?.sv ?? '',
      priceNet: String(s.priceNet ?? ''),
      vatRatePercent: String(s.vatRatePercent ?? ''),
      durationMinutes: String(s.durationMinutes ?? ''),
      category: s.category ?? 'cleaning',
    });
    setError('');
    setModalOpen(true);
  };

  const submit = async () => {
    if (!form.slug.trim() || !form.nameFi.trim()) { setError('Slug and Finnish name are required.'); return; }
    if (form.priceNet.trim() !== '' && Number(form.priceNet) < 0) { setError('Price cannot be negative.'); return; }
    setSaving(true); setError('');
    // Edits start from the stored record so unedited translations, image, icon, extra info, order and featured flag survive.
    const fields = serviceFieldsFromForm(editingRecord, form);
    const result = editingId
      ? await adminServices.update(editingId, fields, editingIsActive)
      : await adminServices.create(fields);
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      showError(result.message, editingId ? 'Service not updated' : 'Service not created');
      return;
    }
    if (!editingId) setStatus('active');
    setForm(EMPTY);
    setEditingId(null);
    setEditingRecord(null);
    setModalOpen(false); await load();
  };

  const toggleStatus = async (s: ServiceRowLocal) => {
    setActivityBusy(s.id); setActivityError('');
    try {
      await setServiceActivity(s.id, !s.isActive);
      await load();
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : 'Could not change service activity. Please retry.');
    } finally {
      setActivityBusy(null);
    }
  };

  const deleteService = async (service: ServiceRowLocal) => {
    if (!(await confirmAction({ title: 'Delete service', confirmLabel: 'Delete service', danger: true, message: `Permanently delete inactive service “${service.name?.values?.fi ?? service.slug}”? Services used by bookings are retained.` }))) return;
    setActivityBusy(service.id); setActivityError('');
    try { await adminServices.deleteInactive(service.id); await load(); }
    catch (failure) { setActivityError(failure instanceof Error ? failure.message : 'Could not delete service. Please retry.'); }
    finally { setActivityBusy(null); }
  };

  return (
    <>
      <PageHeader title="Services" description="Manage cleaning services, prices and descriptions."
        actions={<Button leftSection={<Plus size={16} />} onClick={openAdd}>Add service</Button>} />


      <KeyRequestFee />

      <LifecycleTabs value={status} onChange={setStatus} label="Service activity"
        activeCount={loading ? undefined : services.filter(s => s.isActive).length}
        inactiveCount={loading ? undefined : services.filter(s => !s.isActive).length}>
      {loading ? <Loader /> : visibleServices.length === 0 ? (
        <EmptyState>{services.length === 0 ? 'No services yet.' : `No ${status} services.`}</EmptyState>
      ) : (
        <Table.ScrollContainer minWidth={550}>
          <Table className="admin-card-table" striped highlightOnHover withTableBorder>
            <Table.Thead>
              <Table.Tr><Table.Th>Name</Table.Th><Table.Th>Price</Table.Th><Table.Th>Duration</Table.Th><Table.Th>Status</Table.Th><Table.Th w={120}></Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {visibleServices.map((s) => (
                <Table.Tr key={s.id}>
                  <Table.Td fw={500}><Group gap="sm" wrap="nowrap"><ServiceIcon name={s.icon} /><span>{s.name?.values?.fi ?? s.name?.values?.en ?? ''}</span></Group></Table.Td>
                  <Table.Td>{s.priceNet?.toFixed(2)} € excl. VAT{s.vatRatePercent != null ? ` (${s.vatRatePercent}%)` : ''}</Table.Td>
                  <Table.Td>{s.durationMinutes} min</Table.Td>
                  <Table.Td>
                    {s.isActive
                      ? <Badge color="green">Active</Badge>
                      : <Badge color="gray">Inactive</Badge>}
                  </Table.Td>
                  <Table.Td className="admin-card-actions" aria-label="Actions">
                    <RowMenu label={s.name?.values?.fi ?? s.name?.values?.en ?? s.slug} busy={activityBusy === s.id} actions={[
                      { label: 'Edit', onClick: () => openEdit(s) },
                      !s.isActive && { label: 'Reactivate', disabled: activityBusy !== null && activityBusy !== s.id, onClick: () => void toggleStatus(s) },
                      s.isActive && { label: 'Deactivate', danger: true, disabled: activityBusy !== null && activityBusy !== s.id, onClick: () => void toggleStatus(s) },
                      !s.isActive && { label: 'Delete', danger: true, disabled: activityBusy !== null && activityBusy !== s.id, onClick: () => void deleteService(s) },
                    ]} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      </LifecycleTabs>

      <Modal opened={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Edit service' : 'Add service'} fullScreen={false} radius="md">
        <Stack gap="sm">
          <TextInput label="Slug" required value={form.slug} onChange={set('slug')} />

          <Group grow gap="xs">
            <TextInput label="Name (Finnish)" required value={form.nameFi} onChange={set('nameFi')} />
            <TextInput label="Name (English)" value={form.nameEn} onChange={set('nameEn')} />
            <TextInput label="Name (Swedish)" value={form.nameSv} onChange={set('nameSv')} />
          </Group>

          <Textarea label="Description (Finnish)" value={form.descFi} onChange={set('descFi')} />
          <Textarea label="Description (English)" value={form.descEn} onChange={set('descEn')} />
          <Textarea label="Description (Swedish)" value={form.descSv} onChange={set('descSv')} />

          <Group wrap="wrap" grow gap="xs">
            <NumberInput label="Price (€)" clampBehavior="none" value={form.priceNet} onChange={(v) => setForm((f) => ({ ...f, priceNet: String(v ?? '') }))} />
            <TextInput label="VAT %" inputMode="decimal" value={form.vatRatePercent} onChange={set('vatRatePercent')} />
            <NumberInput label="Duration (min)" value={form.durationMinutes} onChange={(v) => setForm((f) => ({ ...f, durationMinutes: String(v ?? '') }))} />
          </Group>
          {error && <Text size="sm" c="red">{error}</Text>}
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button loading={saving} onClick={submit}>{editingId ? 'Save changes' : 'Create service'}</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

/** The service's own icon (as on the website), in a soft circle. Decorative: the name beside it is what is read out. */
function ServiceIcon({ name }: { name?: string }) {
  const Icon = serviceIcon(name);
  return <ThemeIcon variant="light" radius="xl" size={32} aria-hidden="true" className="admin-service-icon"><Icon size={16} strokeWidth={1.75} /></ThemeIcon>;
}
