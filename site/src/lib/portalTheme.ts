import type { CSSProperties } from 'react';

// The portal screens (partner, account, office) read the one brand theme from app/portal-theme.css. This only sets
// the brand text font on a screen's root; colours come from the --brand-* and --partner-* tokens there.
export const portalTheme = { fontFamily: 'var(--brand-font-text)' } as CSSProperties;
