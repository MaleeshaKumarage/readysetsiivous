// Guards the product vocabulary: one name per concept in user-visible text.
// Each entry is a retired phrase and the term that replaced it. Code identifiers,
// routes and API paths (qualityCycle, /quality-cycle/) are not checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// The optional third entry names files where the old word is still right.
const RETIRED: Array<[RegExp, string, RegExp?]> = [
  [/quality[ -]cycles?(?![A-Za-z])/i, 'Checklist'],
  [/quality reports?\b|laaturaport|kvalitetsrapport/i, 'Status report'],
  [/\bshifts?\b|\bvuoro(t|n|ja)?\b|arbetspass/i, 'Work order'],
  // A lead's recurring follow-up keeps "occurrence"; a cleaning occurrence is a visit.
  [/(?<!future )\boccurrences?\b/i, 'Visit'],
  // The public website speaks to home customers about their property; the app calls a customer site a branch.
  [/\bpropert(y|ies)\b|\bkohte(et|en|ita|ella|elle|eseen|esta)?\b|\bkohde(tta)?\b/i, 'Branch', /^i18n\//],
  // People who clean are employees; "staff" meaning the office is written as "the office". The public site keeps its marketing words.
  [/\bcleaners?\b|\bstaff\b|\bhenkilökun/i, 'Employee (or the office)', /^i18n\//],
];

const root = join(import.meta.dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|json)$/.test(name) && !/\.(test|stories)\./.test(name) ? [path] : [];
  });
}

test('user-visible text uses the agreed product terms', () => {
  const hits: string[] = [];
  for (const file of files(root)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      // Only string contents and JSX text are prose; identifiers, paths and slugs are not.
      // A line holding only words is JSX text that wraps onto its own line.
      const jsxText = /^\s*[A-Za-z][^<>{}=;()'"`]*$/.test(line) && !/^\s*((type|import|export|const|let|return)\b|\w+:)/.test(line) ? [line.trim()] : [];
      // A value compared with === is an enum the API sends, not text.
      // A quoted object key ('Message from the API': translation) is a lookup key, not text.
      const text = line.replace(/[!=]==\s*'[^']*'/g, '').replace(/'[^']*'\s*:/g, '')
        // Literals in a type union ('Employee' | 'Staff') are API values.
        .replace(/'[^']*'\s*\||\|\s*'[^']*'/g, '');
      const prose = [...jsxText, ...[...text.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`|>([^<>{}();=\n]*)</g)]
        .map(match => match.slice(1).find(part => part !== undefined) ?? '')]
        // A lone lowercase word ('shift', 'booking') is a code key, not prose.
        .filter(text => !/^[a-z]+$/.test(text))
        .join(' | ')
        .replace(/\$\{[^}]*\}/g, '')
        .replace(/[\w$]*[a-z][A-Z][\w$]*/g, '').replace(/[\w-]*\/[\w/.-]*/g, '').replace(/\b[a-z0-9]+(?:-[a-z0-9]*)+/g, '');
      for (const [pattern, term, allowedIn] of RETIRED) {
        if (allowedIn?.test(file.slice(root.length + 1))) continue;
        if (pattern.test(prose)) hits.push(`${file.slice(root.length + 1)}:${index + 1} use "${term}": ${line.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(hits, []);
});
