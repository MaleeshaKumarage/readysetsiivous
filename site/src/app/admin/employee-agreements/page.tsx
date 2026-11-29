'use client';

import { AgreementsWorkspace } from '../agreements/AgreementsWorkspace';

// Agreements with employees, such as freelancer contracts. They work exactly like company agreements: a PDF, signers,
// signing links, activity and cancellation.
export default function EmployeeAgreementsPage() {
  return <AgreementsWorkspace party="employee" />;
}
