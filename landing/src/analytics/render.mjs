// Run after asset URL rewriting. The script lives in the landing assets directory.
import {readFileSync} from 'node:fs';
const id = process.env.LANDING_GA_ID || '';
const html = readFileSync(0, 'utf8');
if (id && !/^G-[A-Z0-9]+$/.test(id)) throw new Error('Invalid LANDING_GA_ID');
const marker = '<!-- landing-analytics -->';
if (html.split(marker).length !== 2) throw new Error('Expected one landing analytics marker');
const asset = /src="([^"]*\/)app-icon\.png"/.exec(html);
if (!asset) throw new Error('Missing landing assets directory');
const tag = id ? `<meta name="referrer" content="no-referrer"><script defer src="${asset[1]}landing-analytics.js" data-measurement-id="${id}"></script>` : '';
const preferences = readFileSync(new URL('./preferences.html', import.meta.url), 'utf8');
if (!html.includes('<!-- landing-preferences -->')) throw new Error('Missing preference marker');
process.stdout.write(html.replace(marker, tag).replace('<!-- landing-preferences -->', id ? preferences : ''));
