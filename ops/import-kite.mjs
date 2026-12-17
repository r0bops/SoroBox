// Run with two trusted, local Kite canvas exports in Workbench, Desktop order.
// Keep only presentational layers. Reuse identical sections across screens.
import { readFileSync, writeFileSync } from 'node:fs';
import { themedLayers } from './kite-palette.mjs';

const styles = new Map();
const icons = new Map();
const counts = new Map();
const fragments = new Map();
const screens = {};
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
function intern(map, key, prefix) {
  if (!map.has(key)) map.set(key, prefix + map.size);
  return map.get(key);
}

function render(node) {
  const { type, style, props, name, children } = node;
  const rules = Object.entries(style).map(([k, v]) => k + ':' + String(v).replace('Geist Mono', 'Geist Mono Variable')).sort().join(';');
  if (/[{}<>]|url\s*\(|@import/i.test(rules)) throw Error('Unexpected style');
  const css = rules ? ' class="' + intern(styles, rules, 'k') + '"' : '';
  if (type === 'text') return '<span' + css + '>' + escape(props.text) + '</span>';
  if (type === 'svg') {
    if (/<(?!\/?(?:svg|path|line|rect|circle|ellipse|g|polygon|polyline|defs|linearGradient|stop|clipPath)\b)|\bon\w+=|href=|javascript:/i.test(props.svg)) throw Error('Unexpected vector');
    const id = intern(icons, props.svg, 'v');
    return '<i data-icon="' + escape(name) + '" data-vector="' + id + '"' + css + '></i>';
  }
  const attr = name === 'Frame' ? '' : ' data-layer="' + escape(name) + '"';
  const content = children.map(render).join('');
  const html = '<div' + attr + css + '>' + content + '</div>';
  if (html.length > 700 && node.parent) {
    counts.set(html, (counts.get(html) || 0) + 1);
    return '<template data-part="' + intern(fragments, html, 'p') + '"></template>';
  }
  return html;
}

for (const [index, view] of ['workbench', 'desktop'].entries()) {
  const nodes = JSON.parse(readFileSync(process.argv[index + 2], 'utf8'));
  const byId = new Map(nodes.map(n => [n.id, { ...n, children: [] }]));
  const roots = [];
  for (const n of byId.values()) {
    if (!n.visible) continue;
    (n.parent ? byId.get(n.parent).children : roots).push(n);
  }
  for (const n of byId.values()) n.children.sort((a, b) => a.sort < b.sort ? -1 : 1);
  screens[view] = {};
  for (const n of roots) {
    const id = parseInt(n.name);
    if (!id) continue;
    const title = n.name.replace(/^\d+\s*\/?\s*/, '');
    screens[view][id] = { title, html: render(n) };
  }
}
const parts = {};
const inline = html => html.replace(/<template data-part="(p\d+)"><\/template>/g,
  (match, id) => counts.get(original.get(id)) > 1 ? match : parts[id]);
const original = new Map();
for (const [html, id] of fragments) {
  original.set(id, html);
  parts[id] = inline(html);
}
for (const view of Object.values(screens)) for (const screen of Object.values(view)) screen.html = inline(screen.html);
for (const [id, html] of original) if (counts.get(html) === 1) delete parts[id];
const write = (name, value) => writeFileSync(new URL('../web/design/' + name, import.meta.url), value + '\n');
write('layers.css', themedLayers([...styles].map(([rules, id]) => '.' + id + '{' + rules + '}').join('\n')));
write('vectors.json', JSON.stringify(Object.fromEntries([...icons].map(([svg, id]) => [id, themedLayers(svg)])), null, 2));
write('screens.json', JSON.stringify({ screens, parts }, null, 2));
