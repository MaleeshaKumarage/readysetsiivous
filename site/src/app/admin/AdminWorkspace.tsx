'use client';

import '@mantine/core/styles.css';
import '@mantine/charts/styles.css';
import '@mantine/notifications/styles.css';
import { ToastHost } from '@/components/ToastHost';
import { ConfirmHost } from '@/components/admin/ConfirmDialog';
import { NotificationBell } from '@/components/NotificationBell';
import { PortalSwitch } from '@/components/PortalSwitch';
import './admin.css';
import { adminTheme } from '@/lib/adminTheme';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ThemeContext } from '@/context/ThemeContext';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  MantineProvider, AppShell, Box, NavLink, Group, Text, Button, Stack, Paper, createTheme, Burger, ActionIcon, Tooltip, Drawer,
} from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import {
  LayoutDashboard, ListChecks, Sparkles, Users, Building2, CalendarClock, CalendarCheck2, CheckSquare, Receipt, LogOut, LogIn, UserRound, Package, LayoutGrid, CalendarDays,
  BookOpenCheck, Wallet,
} from 'lucide-react';
import { initAuth, isAuthenticated, isAdmin, authTenant, refreshToken, login, logout } from '@/lib/auth';
import { currentPage } from '@/lib/loginReturn';
import { showError } from '@/lib/toast';
import { labelPhoneCards } from '@/lib/phoneCards';
import { API_URL } from '@/lib/api';
import { PwaInstallButton } from '@/components/PwaInstallButton';
import { QuoteRequestBanner, QuoteRequestProvider, PartnerPendingBadge } from '@/components/QuoteRequests';
import { ACCESS_VERIFY_ERROR, ACCESS_RETRY_LABEL, AccessVerificationError, verifyIdentity } from '@/lib/accessCopy';

const NAV_GROUPS = [
  // The dashboard heads the list on its own; a section label over a single row only adds height.
  { label: '', items: [{ href: '', label: 'Dashboard', icon: LayoutDashboard }] },
  { label: 'Operations', items: [{ href: 'shifts', label: 'Work orders', icon: CalendarClock }, { href: 'bookings', label: 'Bookings', icon: CalendarCheck2 }, { href: 'shifts/scheduler', label: 'Scheduler', icon: CalendarDays }, { href: 'work-queue', label: 'Work queue', icon: ListChecks }, { href: 'quality-cycle', label: 'Checklists', icon: CheckSquare }] },
  { label: 'Customers', items: [{ href: 'leads', label: 'Leads', icon: Users }, { href: 'companies', label: 'Customers', icon: Building2 }, ] },
  { label: 'People', items: [{ href: 'employees', label: 'Employees', icon: Users }] },
  { label: 'Finance', items: [{ href: 'finance', label: 'Ledger', icon: BookOpenCheck }, { href: 'expenses', label: 'Expenses', icon: Wallet }, { href: 'invoices', label: 'Invoices', icon: Receipt }] },
  { label: 'Catalog', items: [{ href: 'services', label: 'Services', icon: Sparkles }, { href: 'inventory', label: 'Inventory', icon: Package }] },
];

// Office pages reached from another page rather than the sidebar, so the header can still name them.
const OTHER_PAGES: { href: string; label: string }[] = [
  { href: 'agreements', label: 'Agreements' }, { href: 'employee-agreements', label: 'Employee agreements' },
  { href: 'partner-requests', label: 'Partner requests' },
  // Reached from the Employees page, so the sidebar still fits a laptop-height window without scrolling.
  { href: 'activity', label: 'Activity' },
];
/** The header name of an office page: the longest sidebar or other-page path that the address starts with. */
function pageTitle(pathname: string): string {
  const base = '/admin/';
  if (pathname === '/admin' || pathname === base) return 'Dashboard';
  const match = [...NAV_GROUPS.flatMap(group => group.items), ...OTHER_PAGES]
    .filter(item => item.href && (pathname === base + item.href || pathname.startsWith(`${base}${item.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match?.label ?? 'Office';
}



// Sign-out that reports a failure instead of leaving the user signed in with no explanation.
function signOut() {
  console.warn('[diag] signOut handler ran');
  logout().catch(() => showError('Sign-out failed. Please retry.', 'Not signed out'));
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [access, setAccess] = useState<'pending' | 'allowed' | 'denied' | 'error'>('pending');
  const [hasOwnWorkIdentity, setHasOwnWorkIdentity] = useState(false);
  const [accessError, setAccessError] = useState(ACCESS_VERIFY_ERROR);
  const verification = useRef(0);
  // Capture before the child provider's layout effect writes its forced scheme.
  const previousScheme = useRef(typeof document === 'undefined' ? null : document.documentElement.getAttribute('data-mantine-color-scheme'));
  const [opened, { toggle, close }] = useDisclosure(false);
  // Desktop keeps the fixed sidebar; phones get the same navigation in a drawer. Only one copy is rendered, so links stay unique.
  const desktop = useMediaQuery('(min-width: 48em)', true);
  const pathname = usePathname() ?? '';
  // Whether the page's own large heading is on screen (phones show the page name in the header only once it is not).
  const [pageHeadingInView, setPageHeadingInView] = useState(true);
  useEffect(() => {
    if (desktop) return;
    let watched: Element | null = null;
    const seen = new IntersectionObserver(entries => setPageHeadingInView(entries.some(e => e.isIntersecting)), { rootMargin: '-72px 0px 0px 0px' });
    const find = () => {
      const heading = document.querySelector('.admin-content h1');
      if (heading === watched) return;
      if (watched) seen.unobserve(watched);
      watched = heading;
      if (heading) seen.observe(heading); else setPageHeadingInView(false);
    };
    const content = document.querySelector('.admin-content');
    const changes = new MutationObserver(find);
    if (content) changes.observe(content, { childList: true, subtree: true });
    setPageHeadingInView(true);
    find();
    return () => { seen.disconnect(); changes.disconnect(); };
  }, [desktop, pathname, access]);

  // Tables that become cards on a phone get their cells labelled whenever the page's content changes.
  useEffect(() => {
    if (access !== 'allowed') return;
    let frame = 0;
    const relabel = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => labelPhoneCards()); };
    const changes = new MutationObserver(relabel);
    changes.observe(document.body, { childList: true, subtree: true });
    relabel();
    return () => { cancelAnimationFrame(frame); changes.disconnect(); };
  }, [access]);

  // A sidebar that scrolls fades at the bottom while more items are below, so hidden items are not a surprise.
  useEffect(() => {
    let handlers: (readonly [HTMLElement, () => void])[] = [];
    const mark = (el: HTMLElement) => { el.dataset.more = String(el.scrollTop + el.clientHeight < el.scrollHeight - 1); };
    const resize = () => handlers.forEach(([el]) => mark(el));
    // The phone drawer mounts its list after this render, so look for the lists on the next frame.
    const frame = requestAnimationFrame(() => {
      handlers = Array.from(document.querySelectorAll<HTMLElement>('.admin-nav-scroll'))
        .map(el => { const h = () => mark(el); el.addEventListener('scroll', h, { passive: true }); mark(el); return [el, h] as const; });
    });
    window.addEventListener('resize', resize);
    return () => { cancelAnimationFrame(frame); handlers.forEach(([el, h]) => el.removeEventListener('scroll', h)); window.removeEventListener('resize', resize); };
  }, [desktop, opened, pathname, access]);


  const verifyAccess = useCallback(async () => {
    const attempt = ++verification.current;
    setAccess('pending');
    setHasOwnWorkIdentity(false);
    try {
      await initAuth();
      if (attempt !== verification.current) return;
      const signedIn = isAuthenticated();
      setAuthed(signedIn); setReady(true);
      if (!signedIn || !isAdmin()) { setAccess('denied'); return; }
      const bearer = await refreshToken();
      if (attempt !== verification.current) return;
      if (!bearer) { setAccess('denied'); return; }
      // Identity verification is deliberately uncached: stale roles and inactive
      // bindings must not mount administrative children or trigger their reads.
      const response = await verifyIdentity(`${API_URL}/api/v1/me`, bearer);
      if (attempt !== verification.current) return;
      if (response.status === 401 || response.status === 403) { setAccess('denied'); return; }
      if (!response.ok) throw new Error('Could not verify your admin access right now. Refresh the page to retry.');
      const identity = await response.json();
      const hasAdmin = Array.isArray(identity.roles) && identity.roles.some((value: unknown) => {
        if (typeof value !== 'string') return false;
        try { const roles = JSON.parse(value)?.roles; return Array.isArray(roles) && roles.includes('admin'); } catch { return false; }
      });
      const allowed = identity.realm === authTenant() && hasAdmin
        && (!identity.employee || (identity.employee.role === 'admin' && identity.employee.isActive === true));
      if (attempt === verification.current) {
        setAccess(allowed ? 'allowed' : 'denied');
        setHasOwnWorkIdentity(allowed && identity.employee?.isActive === true);
      }
    } catch (error) {
      if (attempt === verification.current) { setAccessError(error instanceof AccessVerificationError ? error.message : ACCESS_VERIFY_ERROR); setReady(true); setAccess('error'); }
    }
  }, []);

  useEffect(() => {
    void verifyAccess();
    return () => { verification.current++; };
  }, [verifyAccess]);

  // TEMPORARY diagnostics for the sign-out CI failure; remove before merge.
  useEffect(() => {
    if (access !== 'allowed') return;
    console.warn('[diag] header mounted');
    return () => { console.warn('[diag] header unmounted'); };
  }, [access]);


  // The admin is light on every device. Tailwind's dark: variants follow the site's dark class, so it is removed here
  // and put back for the public site when the admin unmounts.
  const { theme } = useContext(ThemeContext);
  const themeRef = useRef(theme);
  useEffect(() => { themeRef.current = theme; }, [theme]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-admin-theme');
    root.setAttribute('data-admin-theme', 'light');
    root.classList.remove('dark');
    return () => {
      if (previous === null) root.removeAttribute('data-admin-theme');
      else root.setAttribute('data-admin-theme', previous);
      if (previousScheme.current === null) root.removeAttribute('data-mantine-color-scheme');
      else root.setAttribute('data-mantine-color-scheme', previousScheme.current);
      if (themeRef.current === 'dark') root.classList.add('dark');
    };
  }, []);

  const base = `/admin/`;

  if (!ready || (authed && access === 'pending')) {
    return (
      <MantineProvider theme={adminTheme} forceColorScheme="light">
        <Group justify="center" h="100vh">
          <Text c="dimmed">Checking login…</Text>
        </Group>
      </MantineProvider>
    );
  }

  // Verification errors render even when the session check failed before authed was set.
  if ((authed && access !== 'allowed') || access === 'error') {
    return (
      <MantineProvider theme={adminTheme} forceColorScheme="light">
        <Group justify="center" h="100vh" p="md">
          <Paper p="xl" radius="md" w="100%" maw={420} withBorder>
            <Stack>
              <Text component="h1" fw={600}>{access === 'error' ? 'Could not verify access' : 'Admin access required'}</Text>
              <Text role="alert">{access === 'error' ? accessError : 'This account cannot access tenant administration.'}</Text>
              {access === 'error' && <Button onClick={() => void verifyAccess()}>{ACCESS_RETRY_LABEL}</Button>}
              <Button component={Link} href={`/account/?tenant=${encodeURIComponent(authTenant())}`} variant="light"><LayoutGrid size={16} aria-hidden="true" />Portals</Button>
              <ActionIcon variant="subtle" onClick={signOut} aria-label="Sign out" style={{ alignSelf: "flex-start" }}><LogOut size={20} aria-hidden="true" /></ActionIcon>
            </Stack>
          </Paper>
        </Group>
      </MantineProvider>
    );
  }

  if (!authed) {
    return (
      <MantineProvider theme={adminTheme} forceColorScheme="light">
        <Group justify="center" h="100vh" p="md">
          <Paper p="xl" radius="md" w="100%" maw={380} withBorder>
            <Stack align="center">
              <Image src="/brand/readyset-logomark.png" alt="ReadySetSiivous" width={56} height={56} />
              <Text fw={600} size="lg">Admin</Text>
              <Text c="dimmed" size="sm" ta="center">
                Sign in with your ReadySetSiivous admin account.
              </Text>
              <Button fullWidth leftSection={<LogIn size={16} />} onClick={() => login(currentPage())}>
                Sign in
              </Button>
            </Stack>
          </Paper>
        </Group>
      </MantineProvider>
    );
  }

  const brandLink = (
    <Link href="/admin/" onClick={close} className="admin-brand">
      <Image src="/brand/readyset-logomark.png" alt="" width={32} height={32} />
      <Text fw={600}>ReadySet<Text component="span" c="gold.8" fw={600}>Siivous</Text></Text>
    </Link>
  );
  // On a desktop the brand sits in the header above the sidebar, so the sidebar's height goes to navigation.
  const navigationContent = (<>
    {!desktop && brandLink}
    <Box className="admin-nav-scroll" style={{ flexGrow: 1 }}>
      <Stack gap={6}>
        {NAV_GROUPS.map(group => <div key={group.label || 'home'}>
          {group.label && <Text className="admin-nav-label" size="xs" fw={500} c="dimmed" mb={2}>{group.label}</Text>}
          <Stack gap={2}>{group.items.map(item => {
            const href = item.href ? `${base}${item.href}/` : base;
            const active = item.href === '' ? pathname === '/admin' || pathname === '/admin/' : item.href === 'shifts' ? pathname === '/admin/shifts' || pathname === '/admin/shifts/' : pathname.startsWith(base + item.href);
            return <NavLink key={href} component={Link} href={href} label={item.label} aria-label={item.label} rightSection={item.href === 'work-queue' ? <PartnerPendingBadge /> : undefined} leftSection={<item.icon size={18} aria-hidden="true" />} active={active} aria-current={active ? 'page' : undefined} onClick={close} />;
          })}</Stack>
        </div>)}
      </Stack>
    </Box>
    {/* Notifications live in the header bell only (its panel links to the settings); the footer keeps the quiet install action. */}
    <Box className="admin-sidebar-footer" pt={8}><PwaInstallButton variant="subtle" size="sm" language="en" /></Box>
  </>);
  return (
    <MantineProvider theme={adminTheme} forceColorScheme="light">
      <ToastHost />
      <ConfirmHost />
      <QuoteRequestProvider pathname={pathname}><AppShell
        className="admin-shell"
        header={{ height: 'calc(64px + env(safe-area-inset-top, 0px))' }}
        navbar={desktop ? { width: 256, breakpoint: 'sm', collapsed: { mobile: true } } : undefined}
        padding={{ base: 'md', sm: 'xl' }}
      >
        <AppShell.Header className="admin-header">
          <Group h="100%" justify="space-between" wrap="nowrap" gap="xs">
            <Group gap="xs" wrap="nowrap" className="admin-context" style={{ minWidth: 0, flexShrink: 1 }}>
              {desktop && <div className="admin-header-brand">{brandLink}</div>}
              <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" className="admin-burger" aria-label="Toggle navigation" aria-expanded={opened} aria-controls="admin-navigation" />
              {/* On a phone the page's own large heading names the page; the header takes the name only once that heading has scrolled away. */}
              {(desktop || !pageHeadingInView) && <div style={{ minWidth: 0 }} className={desktop ? undefined : 'admin-header-title'}>
                {desktop && <Text size="xs" c="dimmed" className="admin-eyebrow" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Tenant administration</Text>}
                <Text fw={600} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pageTitle(pathname)}</Text>
              </div>}
            </Group>
            <Group gap={4} wrap="wrap" justify="flex-end" className="admin-actions" style={{ minWidth: 0 }}>
              {hasOwnWorkIdentity && <PortalSwitch current="office" officeHref={isAdmin() ? '/admin/' : '/manager/'} officeLabel={isAdmin() ? 'Office' : 'Manager'} tenant={authTenant()} />}
              <NotificationBell settingsHref={`/account/profile/?tenant=${encodeURIComponent(authTenant())}#notifications`} />
              <ActionIcon component={Link} href={`/account/profile/?tenant=${encodeURIComponent(authTenant())}`} variant="subtle" aria-label="Profile"><UserRound size={20} /></ActionIcon>
              <Tooltip label="Sign out" withArrow><ActionIcon variant="subtle" color="gray" onClick={signOut} aria-label="Sign out"><LogOut size={20} /></ActionIcon></Tooltip>
            </Group>
          </Group>
        </AppShell.Header>
        {desktop && <AppShell.Navbar id="admin-navigation" className="admin-sidebar" p="md" aria-label="Administration">
          {navigationContent}
        </AppShell.Navbar>}
        <AppShell.Main><div className="admin-content"><QuoteRequestBanner /><div key={pathname} className="admin-page">{children}</div></div></AppShell.Main>
      </AppShell>
      {!desktop && <Drawer opened={opened} onClose={close} size={256} padding="md" title="Administration" position="left" className="admin-sidebar">
        <nav id="admin-navigation" aria-label="Administration" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>{navigationContent}</nav>
      </Drawer>}
      </QuoteRequestProvider>
    </MantineProvider>
  );
}
