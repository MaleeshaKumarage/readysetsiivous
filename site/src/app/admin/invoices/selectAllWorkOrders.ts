import type { Shift } from '@/lib/adminApi';
import type { ShiftInvoice } from '@/lib/invoiceBillingApi';

/** The server accepts at most this many work orders on one invoice. */
export const MAX_INVOICE_WORK_ORDERS = 50;

export type WorkOrderChoice = {
  /** The work orders to select, by name. */
  ids: string[];
  /** Work orders left out because an issued or paid invoice already covers them for these dates. */
  invoiced: string[];
  /** Work orders whose start or end date keeps them out of these dates. */
  outside: string[];
  /** Work orders past the limit of one invoice. */
  overLimit: string[];
  /** Whether the dates were known, so the invoiced and outside checks ran. */
  dated: boolean;
};

const day = (value?: string | null) => value ? value.slice(0, 10) : '';

/**
 * Every work order of one customer that can go on an invoice for these dates, so "Select all" never picks one
 * the server would refuse. Inactive work orders are left out: they have no visits to bill. A work order with an
 * issued or paid invoice overlapping the dates is left out, the same rule the server applies. A property's main
 * visit shift is checked visit by visit on the server, so it is always kept.
 */
export function selectableWorkOrders(customerShifts: Shift[], invoices: ShiftInvoice[], from: string, to: string): WorkOrderChoice {
  const dated = Boolean(from && to && from <= to);
  const billed = invoices.filter(invoice => (invoice.status === 'Issued' || invoice.status === 'Paid')
    && invoice.periodFrom && invoice.periodTo && day(invoice.periodFrom) <= to && day(invoice.periodTo) >= from);
  const picked: Shift[] = []; const invoiced: string[] = []; const outside: string[] = [];
  for (const shift of [...customerShifts].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!shift.isActive) continue;
    if (dated && ((shift.validFrom && day(shift.validFrom) > to) || (shift.validUntil && day(shift.validUntil) < from))) { outside.push(shift.id); continue; }
    if (dated && !shift.isBranchMain && billed.some(invoice => invoice.lines.some(line => line.shiftId === shift.id))) { invoiced.push(shift.id); continue; }
    picked.push(shift);
  }
  return { ids: picked.slice(0, MAX_INVOICE_WORK_ORDERS).map(shift => shift.id), overLimit: picked.slice(MAX_INVOICE_WORK_ORDERS).map(shift => shift.id), invoiced, outside, dated };
}

const count = (n: number) => `${n} work order${n === 1 ? '' : 's'}`;

/** One line telling the user what "Select all" picked and why any were left out. */
export function describeWorkOrderChoice(choice: WorkOrderChoice): string {
  const parts = [`${count(choice.ids.length)} selected.`];
  if (choice.invoiced.length) parts.push(`${count(choice.invoiced.length)} left out: already invoiced for these dates.`);
  if (choice.outside.length) parts.push(`${count(choice.outside.length)} left out: not running in these dates.`);
  if (choice.overLimit.length) parts.push(`${count(choice.overLimit.length)} left out: one invoice holds at most ${MAX_INVOICE_WORK_ORDERS}. Invoice the rest separately.`);
  if (!choice.dated) parts.push('Choose the invoice dates to leave out work orders already invoiced or not running then.');
  return parts.join(' ');
}
