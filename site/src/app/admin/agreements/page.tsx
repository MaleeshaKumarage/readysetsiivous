'use client';

import { AgreementsWorkspace } from './AgreementsWorkspace';

// Agreements with customer companies. Employee agreements share the same workspace at /admin/employee-agreements/.
export default function AgreementsPage() {
  return <AgreementsWorkspace party="company" />;
}
