import { createTheme, Button, ActionIcon, Paper, NavLink, Notification, type MantineColorsTuple } from '@mantine/core';

// The brand guideline colours (BrandDocument) as Mantine palettes. Shade 7 is brand Navy #14214D and shade 5 of
// `gold` is brand Gold #C9A24A. Every portal that renders Mantine uses this one theme; see app/portal-theme.css.
const brand: MantineColorsTuple = ['#eceef6', '#d6daea', '#adb5d4', '#808dbc', '#5b6aa6', '#3f4f90', '#2a3974', '#14214d', '#0f1a3e', '#0a1230'];
const gold: MantineColorsTuple = ['#fbf6ea', '#f5ebd0', '#ebd9a6', '#e0c57b', '#d6b35d', '#c9a24a', '#b08b38', '#8a6d1f', '#7d6220', '#5e4914'];

export const adminTheme = createTheme({
  // Modals, drawers, menus and toasts follow the device's reduce-motion setting.
  respectReducedMotion: true,
  colors: { brand, gold },
  primaryColor: 'brand',
  primaryShade: 7,
  defaultRadius: 'md',
  fontFamily: "'Work Sans', system-ui, sans-serif",
  // Hierarchy comes from size and colour; headings stay at 600 so the navy text does not shout.
  headings: { fontFamily: "'Outfit', system-ui, sans-serif", fontWeight: '600' },
  components: {
    Button: Button.extend({ styles: { root: { minHeight: 44 } } }),
    ActionIcon: ActionIcon.extend({ styles: { root: { minWidth: 44, minHeight: 44 } } }),
    Paper: Paper.extend({ defaultProps: { radius: 'md' } }),
    // Row height lives in portal-theme.css: 44px for touch, 36px in the office sidebar on a mouse screen.
    NavLink: NavLink.extend({ styles: { root: { borderRadius: 8 } } }),
    // Toast text is the whole message, so it uses body-text contrast (slate 600, 7.6:1 on white) rather than dimmed grey.
    Notification: Notification.extend({ styles: { description: { color: '#475569' }, closeButton: { minWidth: 44, minHeight: 44 } } }),
  },
});
