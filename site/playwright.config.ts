import { defineConfig, devices } from '@playwright/test';

// Device descriptors can name a browser engine this environment does not install; keep only the viewport and device settings.
function withoutBrowser(device: Record<string, unknown>) {
  const { defaultBrowserType: _browser, ...settings } = device as { defaultBrowserType?: string } & Record<string, unknown>;
  return settings;
}

export default defineConfig({
  testDir: './e2e',
  // Partner tests are explicitly included below alongside the existing workflow suites.
  testMatch: ['**/push-notifications.spec.ts', '**/branch-price*.spec.ts', '**/partner*.spec.ts', '**/lifecycle-*.spec.ts', '**/invoice-*.spec.ts', '**/work-queue*.spec.ts', '**/company-integrity.spec.ts', '**/company-clear-related.spec.ts', '**/public-accessibility.spec.ts', '**/public-website-ux.spec.ts', '**/admin.spec.ts', '**/admin-scope.spec.ts', '**/manager.spec.ts', '**/shift-reactivation.spec.ts', '**/shift-filters.spec.ts',
    '**/employee-supplies.spec.ts', '**/office-warnings.spec.ts', '**/employee-stock.spec.ts', '**/shift-row-layout.spec.ts', '**/shift-price-history.spec.ts', '**/shift-controls.spec.ts', '**/shift-design-list.spec.ts', '**/shift-assignment.spec.ts', '**/shift-occurrences.spec.ts', '**/shift-overlap.spec.ts', '**/employee-schedule.spec.ts', '**/scheduler.spec.ts', '**/service-slug-conflict.spec.ts', '**/calendar-access-denied.spec.ts', '**/companies-save-toast.spec.ts', '**/companies-card-layout.spec.ts', '**/company-deactivate-refusal.spec.ts', '**/employees-save-toast.spec.ts', '**/shift-save-toast.spec.ts', '**/agreement-create-toast.spec.ts', '**/agreement-failure-toasts.spec.ts', '**/shift-delete-refusal.spec.ts', '**/services-negative-price.spec.ts', '**/employee-deactivate-network.spec.ts', '**/shift-workspace.spec.ts', '**/work-order-history.spec.ts', '**/admin-activity.spec.ts', '**/shift-dates.spec.ts', '**/shift-varied-times.spec.ts', '**/quality-cycle.spec.ts', '**/my-shifts*.spec.ts', '**/booking-availability.spec.ts', '**/booking-management-key.spec.ts', '**/employee-invite.spec.ts', '**/account-*.spec.ts', '**/entertainment*.spec.ts', '**/booking-admin-management.spec.ts', '**/employee-profile-editor.spec.ts', '**/work-queue-default-window.spec.ts', '**/employees-paging.spec.ts', '**/inventory-*.spec.ts', '**/seo-*.spec.ts', '**/shift-schedule-labels.spec.ts', '**/staff-inbox.spec.ts', '**/admin-dashboard.spec.ts', '**/admin-dashboard-charts.spec.ts', '**/seo-*.spec.ts', '**/accessibility-*.spec.ts', '**/lazy-*.spec.ts', '**/portal-brand-theme.spec.ts', '**/admin-unexpected-data.spec.ts', '**/manager-work-queue.spec.ts', '**/finance-ledger.spec.ts', '**/admin-expenses.spec.ts', '**/employee-expenses.spec.ts', '**/employee-agreements.spec.ts', '**/employee-business-id.spec.ts', '**/admin-error-toasts.spec.ts', '**/admin-toast-ux.spec.ts', '**/admin-ui-quick-wins.spec.ts', '**/admin-polish-workorders-companies.spec.ts', '**/admin-polish-people.spec.ts', '**/admin-polish-finance.spec.ts', '**/admin-polish-crm.spec.ts', '**/admin-polish-catalog.spec.ts', '**/admin-ui-consistency.spec.ts', '**/admin-confirm-dialog.spec.ts', '**/admin-ui-polish.spec.ts', '**/admin-load-errors.spec.ts', '**/admin-signin-return.spec.ts', '**/admin-ui-controls.spec.ts', '**/admin-ui-motion.spec.ts', '**/admin-phone-cards.spec.ts', '**/shift-missing-details.spec.ts', '**/admin-edit-inactive.spec.ts', '**/company-deep-cleaning-price.spec.ts', '**/admin-shell-polish.spec.ts', '**/special-pay.spec.ts', '**/special-pay-visit.spec.ts', '**/login-paths.spec.ts', '**/admin-visit-alerts.spec.ts', '**/work-order-visit-paths.spec.ts', '**/employee-offer-paths.spec.ts', '**/booking-paths.spec.ts', '**/day-map.spec.ts', '**/apartment-keys.spec.ts', '**/key-pickup-keys.spec.ts', '**/day-map-visit-order.spec.ts'],
  timeout: 30000,
  // Compiles every exported route once before tests run (see e2e/global-setup.ts).
  globalSetup: './e2e/global-setup.ts',
  // CI shards the suite across runners and merges the blob reports afterwards.
  reporter: process.env.CI ? [['blob', { outputDir: 'blob-report' }], ['line']] : 'list',
  use: {
    baseURL: 'http://localhost:3000',
    serviceWorkers: 'block',
    // Keep a trace for failing tests in CI so a failure can be replayed from the blob report.
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-touch',
      use: { ...devices['Pixel 5'] },
    },
    // Phone profiles for the real handsets the portals are checked on. Only Chromium is installed here,
    // so the iPhone profile runs on Chromium with the device's viewport, user agent and touch settings.
    {
      name: 'mobile-s24-ultra',
      use: { ...devices['Galaxy S24'], viewport: { width: 412, height: 915 } },
    },
    {
      name: 'mobile-iphone-17-pro-max',
      use: withoutBrowser(devices['iPhone 17 Pro Max']),
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
  },
});
