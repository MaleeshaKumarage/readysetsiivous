'use client';

import { useState } from 'react';
import { Badge, Button, Group, Loader, Text } from '@mantine/core';
import { Plus } from 'lucide-react';
import { LoadError } from '@/components/admin/LoadError';
import type { Branch } from '@/lib/adminApi';
import { keyCount } from '@/lib/keyApi';
import { AddKeysModal } from './AddKeysModal';
import { useKeys } from './KeyBoard';
import { KeyDrawer } from './KeyDrawer';
import { KeyRail } from './KeyRail';

/** A customer's apartments, each with its keys. */
export function CustomerBranches({ companyId, branches, canAdd }: { companyId: string; branches: Branch[]; canAdd: boolean }) {
  const { keys, failed, reload, open, setOpen, changed } = useKeys(companyId);
  const [adding, setAdding] = useState<Branch | null>(null);
  if (branches.length === 0) return <Text size="sm" c="dimmed">No branches yet.</Text>;
  return (
    <>
      {failed && <LoadError title="Keys could not be loaded." onRetry={() => void reload()} />}
      {!keys && !failed && <Loader size="sm" aria-label="Loading keys" />}
      <div className="key-board">
        {branches.map(branch => {
          const own = (keys ?? []).filter(key => key.branchId === branch.id);
          return (
            <section key={branch.id} className="key-apartment" aria-label={branch.name}>
              <Group justify="space-between" wrap="nowrap" align="flex-start" gap="xs">
                <div style={{ minWidth: 0 }}>
                  <h3>{branch.name}{branch.city ? ` · ${branch.city}` : ''}</h3>
                  {keys && <p>{own.length ? keyCount(own) : 'No keys registered'}</p>}
                </div>
                {!branch.isActive ? <Badge color="gray" size="sm" style={{ flex: 'none' }}>Inactive</Badge>
                  : keys && canAdd && <Button variant="light" size="sm" style={{ flex: 'none' }} leftSection={<Plus size={14} aria-hidden="true" />} aria-label={`Add keys for ${branch.name}`} onClick={() => setAdding(branch)}>Keys</Button>}
              </Group>
              {own.length > 0 && <KeyRail keys={own} onOpen={setOpen} />}
            </section>
          );
        })}
      </div>
      <AddKeysModal opened={adding !== null} apartment={adding && { branchId: adding.id, branchName: adding.name }} onClose={() => setAdding(null)} onAdded={() => void reload()} />
      <KeyDrawer apartmentKey={open} onClose={() => setOpen(null)} onChanged={changed} onStale={() => void reload()} />
    </>
  );
}
