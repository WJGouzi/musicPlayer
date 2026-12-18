import fs from 'node:fs';
import path from 'node:path';

/**
 * Extracts a markdown release section matching `## <tag>` (or `## v<version>`) from CHANGELOG.md.
 */
export function extractChangelogSection(changelogMarkdown, rawTag) {
  const cleanTag = String(rawTag || '').trim().replace(/^v/i, '');
  if (!changelogMarkdown || !cleanTag) return '';

  const lines = String(changelogMarkdown).split(/\r?\n/);
  const headingRe = new RegExp(`^##\\s+v?${cleanTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`, 'i');
  let capturing = false;
  const captured = [];

  for (const line of lines) {
    if (!capturing) {
      if (headingRe.test(line.trim())) {
        capturing = true;
      }
      continue;
    }
    if (/^##\s+/.test(line.trim())) {
      break;
    }
    captured.push(line);
  }

  return captured.join('\n').trim();
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isCliEntry) {
  const tag = process.argv[2] || process.env.TAG || '';
  const changelogPath = path.resolve(process.cwd(), 'CHANGELOG.md');
  const raw = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const notes = extractChangelogSection(raw, tag);
  process.stdout.write(notes);
}
