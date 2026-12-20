'use client';

import { showError, showSuccess } from '@/lib/toast';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Table, Modal, TextInput, Select, Group, Stack, Text, Loader, Badge, ActionIcon, Tooltip, CopyButton, Paper } from '@mantine/core';
import { Plus, Trash2, Copy, Mail, Check } from 'lucide-react';
import { adminAgreements, adminEmployees, adminSendResult, authorizedFetch, invalidateAdminCache, type AgreementListItem, type AgreementDetail, type Employee, type LegacyAgreementRepairPreview } from '@/lib/adminApi';
import { AgreementEmailCopyButton } from '@/components/AgreementEmailCopyButton';
import { agreementEmail } from '@/lib/agreementEmail';
import { CompanyPicker } from '@/components/admin/CompanyPicker';
import { LifecycleTabs, inLifecycle, type LifecycleStatus } from '@/components/LifecycleTabs';
import { useErrorToast } from '../../../lib/useErrorToast';
import { EmptyState } from '@/components/admin/EmptyState';
import { PageHeader } from '@/components/admin/PageHeader';
import { confirmAction } from '@/components/admin/ConfirmDialog';
import { LoadError } from '@/components/admin/LoadError';
import { RowMenu } from '@/components/admin/RowMenu';

/** Who an agreement is with: a customer company, or an employee (such as a freelancer contract). Both work the same way. */
export type AgreementParty = 'company' | 'employee';

const employeeName = (employee: Employee) => `${employee.firstName} ${employee.lastName}`.trim() || employee.email;

/** Picks the employee an agreement is with. Inactive employees are listed last and marked. */
function EmployeePicker({ value, onChange, employees }: { value: string | null; onChange: (value: string | null) => void; employees: Employee[] | null }) {
  const data = (employees ?? []).slice().sort((a, b) => Number(b.isActive) - Number(a.isActive) || employeeName(a).localeCompare(employeeName(b)))
    .map(employee => ({ value: employee.id, label: `${employeeName(employee)} (${employee.email})${employee.isActive ? '' : ' · inactive'}` }));
  return <Select label="Employee" required searchable placeholder={employees === null ? 'Loading employees…' : 'Choose employee'} nothingFoundMessage="No employee found"
    data={data} value={value} onChange={onChange} disabled={employees === null} />;
}

/**
 * Agreements for one party. Used as the office's own page (Agreements, Employee agreements is gone from the menu) and,
 * embedded, as the Agreements tab of a company or an employee: then the party is fixed, the page heading is hidden,
 * and only that party's agreements are listed.
 */
export function AgreementsWorkspace({ party, companyId: fixedCompanyId, employeeId: fixedEmployeeId, embedded = false }: {
  party: AgreementParty; companyId?: string; employeeId?: string; embedded?: boolean;
}) {
  const forEmployees = party === 'employee';
  const [employees, setEmployees] = useState<Employee[] | null>(forEmployees ? null : []);
  const [listFailed, setListFailed] = useState(false);
  const [items, setItems] = useState<AgreementListItem[] | null>(null);
  const [lifecycle, setLifecycle] = useState<LifecycleStatus>('active');
  const visibleItems = items?.filter(item => inLifecycle(item, lifecycle)) ?? [];
  const [lifecycleError, setLifecycleError] = useState('');
  const [lifecycleBusy, setLifecycleBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [companyId, setCompanyId] = useState<string | null>(fixedCompanyId ?? null);
  const [employeeId, setEmployeeId] = useState<string | null>(fixedEmployeeId ?? null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [signers, setSigners] = useState<{ name: string; email: string }[]>([{ name: '', email: '' }]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [selectedAgreement, setSelectedAgreement] = useState<AgreementDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [newSigner, setNewSigner] = useState({ name: '', email: '' });
  const [moveEmail, setMoveEmail] = useState('');
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState('');

  const [createdAgreement, setCreatedAgreement] = useState<AgreementDetail | null>(null);
  const [repairPreview, setRepairPreview] = useState<LegacyAgreementRepairPreview | null>(null);
  const [repairLoading, setRepairLoading] = useState(!forEmployees);
  const [repairSelections, setRepairSelections] = useState<Record<string, string | null>>({});
  const [repairBusy, setRepairBusy] = useState<string | null>(null);
  const [repairError, setRepairError] = useState('');
  const [repairLoadFailed, setRepairLoadFailed] = useState(false);
  useErrorToast(repairError);

  // Badge colours are the dark shades so white text keeps a 4.5:1 contrast.
  // A failed list read comes back as null: keep the rows already on screen and report false.
  const load = useCallback(async () => {
    const list = embedded
      ? await (forEmployees ? adminAgreements.listForEmployee(fixedEmployeeId ?? '') : adminAgreements.listForCustomer(fixedCompanyId ?? ''))
      : forEmployees ? await adminAgreements.listEmployees() : await adminAgreements.list();
    setListFailed(list === null);
    if (list) setItems(list);
    return list !== null;
  }, [forEmployees, embedded, fixedEmployeeId, fixedCompanyId]);
  const loadRepairPreview = useCallback(async () => {
    setRepairLoading(true);
    try {
      const preview = await adminAgreements.legacyRepairPreview();
      setRepairPreview(preview);
      setRepairLoadFailed(!preview);
      setRepairSelections(Object.fromEntries((preview?.agreements ?? []).map(item => [item.agreementId, null])));
    } catch {
      setRepairPreview(null);
      setRepairLoadFailed(true);
    } finally { setRepairLoading(false); }
  }, []);
  // Loads once per list (party and company or employee). Development runs effects twice; the key keeps that to one request.
  const listKey = `${embedded}|${party}|${fixedCompanyId ?? ''}|${fixedEmployeeId ?? ''}`;
  const loadedKey = useRef<string | null>(null);
  useEffect(() => {
    if (loadedKey.current === listKey) return;
    loadedKey.current = listKey;
    void load();
  }, [load, listKey]);
  // A customer workspace link carries ?company=, and an employee row ?employee=: the form opens with that party already selected.
  useEffect(() => {
    if (embedded) return;
    const preselected = new URLSearchParams(window.location.search).get(forEmployees ? 'employee' : 'company');
    if (preselected) { if (forEmployees) setEmployeeId(preselected); else setCompanyId(preselected); setOpen(true); }
  }, [forEmployees, embedded]);
  useEffect(() => {
    if (!forEmployees) return;
    let live = true;
    void adminEmployees.list(true).then(list => { if (live) setEmployees(list ?? []); }).catch(() => { if (live) setEmployees([]); });
    return () => { live = false; };
  }, [forEmployees]);
  // The employee usually signs their own contract: suggest them as the first signer while the signer rows are still empty.
  useEffect(() => {
    const employee = employees?.find(e => e.id === employeeId);
    if (!employee) return;
    setSigners(current => current.length === 1 && !current[0].name.trim() && !current[0].email.trim() ? [{ name: employeeName(employee), email: employee.email }] : current);
  }, [employeeId, employees]);
  // The legacy panel is the office's own page only; on a company it is shown there, with a link to that company.
  useEffect(() => { if (!forEmployees) loadRepairPreview(); }, [forEmployees, loadRepairPreview]);

  const linkHere = async (agreementId: string, expectedVersion: string) => {
    if (!companyId) return;
    setRepairBusy(agreementId); setRepairError('');
    const result = await adminAgreements.repairLegacyCompany(agreementId, companyId, expectedVersion);
    if (!result.ok) setRepairError(result.error || 'Could not link this agreement.');
    else { invalidateAdminCache(); await load(); await loadRepairPreview(); }
    setRepairBusy(null);
  };

  const repairCompany = async (agreementId: string) => {
    const selectedCompanyId = repairSelections[agreementId];
    const candidate = repairPreview?.agreements.find(item => item.agreementId === agreementId);
    if (!selectedCompanyId || !candidate) return;
    setRepairBusy(agreementId); setRepairError('');
    const result = await adminAgreements.repairLegacyCompany(agreementId, selectedCompanyId, candidate.expectedVersion);
    if (!result.ok) setRepairError(result.error || 'Could not repair this agreement.');
    else await loadRepairPreview();
    setRepairBusy(null);
  };

  const changeActivity = async (agreement: AgreementListItem) => {
    setLifecycleBusy(agreement.id); setLifecycleError('');
    try {
      const response = await authorizedFetch(`/api/v1/admin/agreements/${agreement.id}/${agreement.isActive ? 'deactivate' : 'activate'}`, { method: 'POST' });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.detail || problem.title || 'Could not update agreement activity. Please retry.');
      }
      invalidateAdminCache(); await load();
    } catch (failure) { const message = failure instanceof Error ? failure.message : 'Could not update agreement activity. Please retry.'; setLifecycleError(message); showError(message, 'Agreement activity not changed'); }
    finally { setLifecycleBusy(null); }
  };

  const deleteAgreement = async (agreement: AgreementListItem) => {
    const signed = agreement.hasSignedEvidence || agreement.signedCount > 0 || agreement.status === 'PartiallySigned' || agreement.status === 'Completed';
    const message = signed
      ? `Permanently delete signed agreement “${agreement.title}”? Its signing and download links will stop working. This cannot be undone.`
      : `Permanently delete inactive agreement “${agreement.title}”? This cannot be undone.`;
    if (!(await confirmAction({ title: 'Delete agreement', confirmLabel: 'Delete agreement', danger: true, message: message }))) return;
    setLifecycleBusy(agreement.id); setLifecycleError('');
    try { await adminAgreements.deleteInactive(agreement.id, signed); await load(); }
    catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Could not delete agreement. Please retry.';
      if (!signed && message.toLowerCase().includes('signed evidence')) {
        invalidateAdminCache(); await load();
      }
      setLifecycleError(message); showError(message, 'Agreement not deleted');
    }
    finally { setLifecycleBusy(null); }
  };

  const create = async () => {
    const validSigners = signers.filter((s) => s.name.trim() && s.email.trim());
    const partyId = forEmployees ? employeeId : companyId;
    if (!pdf || !partyId || !title.trim()) { setError(`${forEmployees ? 'Employee' : 'Customer'}, title and PDF are required.`); return; }
    if (validSigners.length === 0) { setError('At least one signer with name and email is required.'); return; }
    setSubmitting(true); setError('');
    const res = await adminAgreements.create(title.trim(), forEmployees ? { employeeId: partyId } : { companyId: partyId }, pdf, validSigners);
    setSubmitting(false);
    if (!res.ok) { setError(res.error); showError(res.error, 'Agreement not created'); return; }
    setLifecycle('active');
    setOpen(false); setTitle(''); setCompanyId(null); setEmployeeId(null); setPdf(null); setSigners([{ name: '', email: '' }]);
    setCreatedAgreement(res.data);
    load();
  };

  const handleDownload = (id: string) => {
    adminAgreements.downloadDocument(id);
  };

  // Signers can change only while the agreement is open; once it is completed or cancelled the record is final.
  const canChangeSigners = (status: string) => status === 'Draft' || status === 'PartiallySigned';

  const reloadSelected = async (id: string) => {
    invalidateAdminCache();
    // The dialog's detail is fetched first, so a list-only failure never discards a good refresh.
    const detail = await adminAgreements.get(id);
    // A failed read comes back as null; keep the last good view and report the refresh failure instead of blanking the dialog.
    if (!detail) throw new Error('The agreement could not be refreshed.');
    setSelectedAgreement(detail);
    if (!(await load())) showError('The agreement list could not be refreshed. Reload the page to see the latest list.', 'List not refreshed');
  };

  // Runs one signer change. The busy flag is always cleared, and a failed reload is shown as a message, not left unhandled.
  const runDetailChange = async (
    failureTitle: string,
    change: () => Promise<{ ok: true } | { ok: false; message: string }>,
    onSuccess?: () => void,
  ) => {
    if (!selectedAgreement) return;
    const agreementId = selectedAgreement.id;
    setDetailBusy(true); setDetailError('');
    try {
      const result = await change();
      if (!result.ok) { setDetailError(result.message); showError(result.message, failureTitle); return; }
      onSuccess?.();
      await reloadSelected(agreementId);
    } catch {
      const message = 'The change may have been saved, but the agreement could not be refreshed. Close and reopen it to check the current signers.';
      setDetailError(message); showError(message, 'Agreement not refreshed');
    } finally {
      setDetailBusy(false);
    }
  };

  const addDetailSigner = async () => {
    if (!selectedAgreement) return;
    const name = newSigner.name.trim();
    const email = newSigner.email.trim();
    if (!name || !email) { setDetailError('Enter a name and an email address for the new signer.'); return; }
    await runDetailChange('Signer not added',
      () => adminSendResult(`/api/v1/admin/agreements/${selectedAgreement.id}/signers`, 'POST', { name, email }),
      () => setNewSigner({ name: '', email: '' }));
  };

  const removeDetailSigner = async (signerId: string) => {
    if (!selectedAgreement) return;
    const signer = selectedAgreement.signers.find(s => s.id === signerId);
    if (!(await confirmAction({ title: 'Remove signer', confirmLabel: 'Remove signer', danger: true, message: `Remove ${signer?.name ?? 'this signer'} (${signer?.email ?? ''}) from “${selectedAgreement.title}”? Their signing link will stop working.` }))) return;
    await runDetailChange('Signer not removed',
      () => adminSendResult(`/api/v1/admin/agreements/${selectedAgreement.id}/signers/${signerId}`, 'DELETE'));
  };

  const cancelDetailAgreement = async () => {
    if (!selectedAgreement) return;
    if (!(await confirmAction({ title: 'Cancel agreement', confirmLabel: 'Cancel agreement', danger: true, message: `Cancel agreement “${selectedAgreement.title}”? Signers will no longer be able to open or sign it. Signed copies stay on record.` }))) return;
    await runDetailChange('Agreement not cancelled',
      () => adminSendResult(`/api/v1/admin/agreements/${selectedAgreement.id}/cancel`, 'POST'));
  };

  // A company agreement that really belongs to an employee (such as a freelancer contract) moves to that employee as it is.
  const moveToEmployee = async () => {
    if (!selectedAgreement) return;
    const email = moveEmail.trim();
    if (!email) { setDetailError('Enter the employee\'s email address.'); return; }
    if (!(await confirmAction({ title: 'Move agreement', confirmLabel: 'Move agreement', message: `Move “${selectedAgreement.title}” to the employee ${email}? It leaves this customer's agreements. Signed copies, signatures and links are kept.` }))) return;
    setDetailBusy(true); setDetailError('');
    const result = await adminAgreements.moveToEmployee(selectedAgreement.id, email);
    setDetailBusy(false);
    if (!result.ok) { setDetailError(result.message); showError(result.message, 'Agreement not moved'); return; }
    setDetailModalOpen(false); setSelectedAgreement(null); setMoveEmail('');
    showSuccess(`“${selectedAgreement.title}” is now on the employee's Agreements tab.`, 'Agreement moved');
    if (!(await load())) showError('The agreement list could not be refreshed. Reload the page to see the latest list.', 'List not refreshed');
  };

  const openDetail = async (id: string) => {
    setLoadingDetail(true);
    setDetailError(''); setNewSigner({ name: '', email: '' }); setMoveEmail(''); setSelectedAgreement(null);
    setDetailModalOpen(true);
    try {
      const detail = await adminAgreements.get(id);
      setSelectedAgreement(detail);
      if (!detail) setDetailError('This agreement could not be loaded. Close it and try again.');
    } catch {
      setDetailError('This agreement could not be loaded. Close it and try again.');
    } finally {
      setLoadingDetail(false);
    }
  };

  const getSignLink = (token: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/fi/sign?token=${encodeURIComponent(token)}`;
  };

  const renderSignerActions = (agreementTitle: string, signerName: string, signerEmail: string, token: string) => {
    const link = getSignLink(token);
    const body = agreementEmail(agreementTitle, signerName, link).text;
    const subject = encodeURIComponent(`Sopimus allekirjoitettavaksi: ${agreementTitle}`);
    const mailto = `mailto:${signerEmail}?subject=${subject}&body=${encodeURIComponent(body)}`;

    return (
      <Group gap={6} wrap="wrap">
        <CopyButton value={link} timeout={2000}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? 'Link copied' : 'Copy signing link'} withArrow>
              <Button size="xs" variant="light" color={copied ? 'teal' : 'blue'} leftSection={copied ? <Check size={14} /> : <Copy size={14} />} onClick={copy}>
                {copied ? 'Copied link' : 'Copy link'}
              </Button>
            </Tooltip>
          )}
        </CopyButton>

        <AgreementEmailCopyButton title={agreementTitle} signerName={signerName} link={link} />

        <Tooltip label="Open mail app (plain text); use Copy email for formatting" withArrow>
          <ActionIcon component="a" aria-label="Open mail app (plain text)" href={mailto} variant="subtle" size="sm">
            <Mail size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
    );
  };

  const newButton = <Button leftSection={<Plus size={16} />} onClick={() => setOpen(true)}>{forEmployees ? 'New employee agreement' : 'New agreement'}</Button>;
  return (
    <>
      {embedded ? <Group justify="flex-end" mb="md">{newButton}</Group> : (
        <PageHeader title={forEmployees ? 'Employee agreements' : 'Agreements'}
          description={forEmployees ? 'Agreements sent to employees to sign, and who has signed.' : 'Customer agreements sent to sign, and who has signed.'}
          actions={newButton} />
      )}

      {listFailed && <LoadError title="Agreements could not be loaded." onRetry={() => void load()} retryLabel="Retry agreements" />}
      {embedded && !forEmployees && !repairLoading && repairPreview && repairPreview.agreements.length > 0 && <Paper withBorder p="md" mb="md" radius="md">
        <Stack gap="sm">
          <div><Text fw={600}>Legacy agreements needing a customer link</Text><Text size="sm" c="dimmed">These unsigned agreements lost their company. Link one to {companyId ? 'this customer' : 'a customer'} only if it belongs here.</Text></div>
          <Table.ScrollContainer minWidth={520}><Table className="admin-card-table" withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Agreement</Table.Th><Table.Th>Status</Table.Th><Table.Th>Action</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>{repairPreview.agreements.map(item => <Table.Tr key={item.agreementId}>
              <Table.Td>{item.title}</Table.Td><Table.Td>{item.status}</Table.Td>
              <Table.Td><Button size="xs" loading={repairBusy === item.agreementId} disabled={!!repairBusy} onClick={() => linkHere(item.agreementId, item.expectedVersion)}>Link to this customer</Button></Table.Td>
            </Table.Tr>)}</Table.Tbody>
          </Table></Table.ScrollContainer>
        </Stack>
      </Paper>}
      {!forEmployees && !embedded && (repairLoading || repairLoadFailed || (repairPreview && repairPreview.agreements.length > 0)) && <Paper withBorder p="md" mb="md" radius="md">
        <Stack gap="sm">
          <div><Text fw={600}>Legacy agreements needing a customer link</Text><Text size="sm" c="dimmed">Review each unsigned agreement and select its correct customer. Signed agreements are excluded.</Text></div>
          {repairLoading && <Loader size="sm" />}
          {!repairLoading && repairLoadFailed && <LoadError title="Legacy agreement links could not be loaded." onRetry={() => void loadRepairPreview()} />}
          {!repairLoading && repairPreview?.agreements.length === 0 && <Text size="sm" c="dimmed">No eligible legacy agreements need repair.</Text>}
          {!repairLoading && repairPreview && repairPreview.agreements.length > 0 && <>
          <Table.ScrollContainer minWidth={650}><Table className="admin-card-table" withTableBorder>
            <Table.Thead><Table.Tr><Table.Th>Agreement</Table.Th><Table.Th>Status</Table.Th><Table.Th>Customer</Table.Th><Table.Th>Action</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>{repairPreview.agreements.map(item => <Table.Tr key={item.agreementId}>
              <Table.Td>{item.title}</Table.Td><Table.Td>{item.status}</Table.Td>
              <Table.Td><Select aria-label={`Customer for ${item.title}`} placeholder="Choose customer" searchable data={repairPreview.companies.map(company => ({ value: company.id, label: `${company.name}${company.isActive ? '' : ' (inactive)'}` }))} value={repairSelections[item.agreementId] ?? null} onChange={value => setRepairSelections(current => ({ ...current, [item.agreementId]: value }))} /></Table.Td>
              <Table.Td><Button size="xs" loading={repairBusy === item.agreementId} disabled={!repairSelections[item.agreementId] || !!repairBusy} onClick={() => repairCompany(item.agreementId)}>Apply reviewed link</Button></Table.Td>
            </Table.Tr>)}</Table.Tbody>
          </Table></Table.ScrollContainer>
          </>}
        </Stack>
      </Paper>}
      <LifecycleTabs value={lifecycle} onChange={setLifecycle} label="Agreement activity"
        activeCount={items?.filter(item => item.isActive).length} inactiveCount={items?.filter(item => !item.isActive).length}>
      {items === null ? (listFailed ? null : <Loader aria-label="Loading agreements" />) : items.length === 0 ? (
        <EmptyState>{embedded ? `No agreements for this ${forEmployees ? 'employee' : 'customer'} yet.` : 'No agreements yet.'}</EmptyState>
      ) : visibleItems.length === 0 ? (
        <Text c="dimmed">No {lifecycle} agreements. Check the {lifecycle === 'active' ? 'Inactive' : 'Active'} tab.</Text>
      ) : (
        <Table.ScrollContainer minWidth={600}>
          <Table className="admin-card-table" striped highlightOnHover withTableBorder>
            <Table.Thead>
              <Table.Tr><Table.Th>Title</Table.Th><Table.Th>{forEmployees ? 'Employee' : 'Customer'}</Table.Th><Table.Th>Code</Table.Th><Table.Th>Signers</Table.Th><Table.Th>Status</Table.Th><Table.Th w={72}><span className="admin-visually-hidden">Actions</span></Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {visibleItems.map((a) => (
                <Table.Tr key={a.id}>
                  <Table.Td fw={500}>{a.title}</Table.Td>
                  <Table.Td>{(forEmployees ? a.employeeName : a.companyName) ?? '—'}</Table.Td>
                  <Table.Td>{a.code}</Table.Td>
                  <Table.Td>{a.signedCount} / {a.signerCount}</Table.Td>
                  <Table.Td><Badge color={a.isActive ? 'teal.9' : 'gray.7'}>{a.status}</Badge></Table.Td>
                  <Table.Td className="admin-card-actions" aria-label="Actions">
                    <RowMenu label={a.title} busy={lifecycleBusy === a.id} actions={[
                      { label: 'Signers', onClick: () => void openDetail(a.id) },
                      { label: 'PDF', onClick: () => void handleDownload(a.id) },
                      a.isActive && { label: 'Deactivate', danger: true, disabled: !!lifecycleBusy, onClick: () => void changeActivity(a) },
                      !a.isActive && { label: 'Reactivate', disabled: !!lifecycleBusy || a.status === 'Cancelled', hint: a.status === 'Cancelled' ? 'Cancelled agreements cannot be reactivated.' : undefined, onClick: () => void changeActivity(a) },
                      !a.isActive && { label: 'Delete', danger: true, disabled: !!lifecycleBusy, onClick: () => void deleteAgreement(a) },
                    ]} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      </LifecycleTabs>

      {/* New Agreement Modal */}
      <Modal opened={open} onClose={() => setOpen(false)} title={forEmployees ? 'New employee agreement' : 'New agreement'} size="lg" radius="md">
        <Stack gap="sm">
          {embedded ? null : forEmployees ? <EmployeePicker value={employeeId} onChange={setEmployeeId} employees={employees} /> : <CompanyPicker required value={companyId} onChange={setCompanyId} />}
          <TextInput label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
          <div>
            {/* Required like Title, so it carries the same asterisk. */}
            <Text component="label" htmlFor="agreement-pdf" size="sm" fw={500} mb={4} display="block">PDF document <span aria-hidden="true" style={{ color: 'var(--mantine-color-error)' }}>*</span></Text>
            <input id="agreement-pdf" type="file" accept=".pdf" required aria-required="true" onChange={(e) => setPdf(e.target.files?.[0] ?? null)} style={{ width: '100%' }} />
          </div>
          <Stack gap={8}>
            <Text size="sm" fw={500}>Signers</Text>
            {signers.map((s, i) => (
              <Group key={i} gap={8} wrap="nowrap" align="center">
                <TextInput placeholder="Name" aria-label={`Signer ${i + 1} name`} value={s.name} onChange={(e) => { const n = [...signers]; n[i].name = e.target.value; setSigners(n); }} style={{ flex: 1 }} />
                <TextInput type="email" placeholder="Email" aria-label={`Signer ${i + 1} email`} value={s.email} onChange={(e) => { const n = [...signers]; n[i].email = e.target.value; setSigners(n); }} style={{ flex: 1 }} />
                <ActionIcon variant="subtle" color="red" aria-label={`Remove signer ${i + 1}`} onClick={() => setSigners(signers.filter((_, j) => j !== i))}><Trash2 size={16} /></ActionIcon>
              </Group>
            ))}
            <Button size="xs" variant="light" leftSection={<Plus size={14} />} onClick={() => setSigners([...signers, { name: '', email: '' }])}>Add signer</Button>
          </Stack>
          {error && <Text size="sm" c="red">{error}</Text>}
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setOpen(false)}>Cancel</Button>
            <Button loading={submitting} onClick={create}>Create</Button>
          </Group>
        </Stack>
      </Modal>

      {/* Agreement Detail / Signers Modal */}
      <Modal opened={detailModalOpen} onClose={() => { setDetailModalOpen(false); setSelectedAgreement(null); }} title={selectedAgreement?.title ?? 'Agreement Signers'} size="lg" radius="md">
        {loadingDetail ? (
          <Loader />
        ) : !selectedAgreement ? (
          <Text size="sm" c="red" role="alert">{detailError || 'This agreement could not be loaded. Close it and try again.'}</Text>
        ) : (
          <Stack gap="md">
            <Group justify="space-between" wrap="wrap">
              <Text size="sm">Code: <b>{selectedAgreement.code}</b></Text>
              <Badge color={selectedAgreement.isActive ? 'teal.9' : 'gray.7'}>{selectedAgreement.status}</Badge>
            </Group>
            <Text size="sm" fw={500}>Signers ({selectedAgreement.signedCount}/{selectedAgreement.signerCount} signed):</Text>
            <Stack gap="xs">
              {selectedAgreement.signers.map((s) => (
                <Stack key={s.id} p="xs" style={{ border: '1px solid var(--mantine-color-gray-3)', borderRadius: 8 }}>
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <div>
                      <Text size="sm" fw={500}>{s.name}</Text>
                      <Text size="xs" c="dimmed">{s.email}</Text>
                    </div>
                    <Group gap="xs">
                      <Badge size="sm" color={s.status === 'Signed' ? 'teal.9' : 'gray.7'}>{s.status}</Badge>
                      {canChangeSigners(selectedAgreement.status) && s.status !== 'Signed' && (
                        <ActionIcon variant="subtle" color="red" aria-label={`Remove signer ${s.name}`} disabled={detailBusy} onClick={() => removeDetailSigner(s.id)}><Trash2 size={16} /></ActionIcon>
                      )}
                    </Group>
                  </Group>
                  {renderSignerActions(selectedAgreement.title, s.name, s.email, s.token)}
                </Stack>
              ))}
            </Stack>
            {canChangeSigners(selectedAgreement.status) ? (
              <Stack gap="xs">
                <Text size="sm" fw={500}>Add signer</Text>
                <Group align="flex-end" wrap="wrap">
                  <TextInput label="Name" value={newSigner.name} onChange={(e) => setNewSigner({ ...newSigner, name: e.target.value })} style={{ flex: 1, minWidth: 160 }} />
                  <TextInput label="Email" type="email" value={newSigner.email} onChange={(e) => setNewSigner({ ...newSigner, email: e.target.value })} style={{ flex: 1, minWidth: 200 }} />
                  <Button size="sm" leftSection={<Plus size={14} />} loading={detailBusy} onClick={addDetailSigner}>Add signer</Button>
                </Group>
              </Stack>
            ) : (
              <Text size="sm" c="dimmed">Signers cannot be changed on a {selectedAgreement.status.toLowerCase()} agreement.</Text>
            )}
            {!forEmployees && (
              <Stack gap="xs">
                <Text size="sm" fw={500}>Move to an employee</Text>
                <Text size="xs" c="dimmed">For an agreement that belongs to an employee, such as a freelancer contract. Signed copies, signatures and links are kept.</Text>
                <Group align="flex-end" wrap="wrap">
                  <TextInput label="Employee email" type="email" value={moveEmail} onChange={(e) => setMoveEmail(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
                  <Button size="sm" variant="light" loading={detailBusy} onClick={moveToEmployee}>Move to employee</Button>
                </Group>
              </Stack>
            )}
            {detailError && <Text size="sm" c="red" role="alert">{detailError}</Text>}
            {canChangeSigners(selectedAgreement.status) && (
              <Group justify="flex-end">
                <Button color="red" variant="light" size="sm" disabled={detailBusy} onClick={cancelDetailAgreement}>Cancel agreement</Button>
              </Group>
            )}
          </Stack>
        )}
      </Modal>

      {/* Post-Creation Signer Links Modal */}
      <Modal opened={createdAgreement !== null} onClose={() => setCreatedAgreement(null)} title="Agreement Created Successfully" size="lg" radius="md">
        {createdAgreement && (
          <Stack gap="md">
            <Text size="sm">Agreement <b>{createdAgreement.title}</b> has been created. Use the buttons below to copy signing links or email messages for each signer:</Text>
            <Stack gap="xs">
              {createdAgreement.signers.map((s) => (
                <Stack key={s.id} p="xs" style={{ border: '1px solid var(--mantine-color-gray-3)', borderRadius: 8 }}>
                  <div>
                    <Text size="sm" fw={500}>{s.name}</Text>
                    <Text size="xs" c="dimmed">{s.email}</Text>
                  </div>
                  {renderSignerActions(createdAgreement.title, s.name, s.email, s.token)}
                </Stack>
              ))}
            </Stack>
            <Group justify="flex-end">
              <Button onClick={() => setCreatedAgreement(null)}>Close</Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}
