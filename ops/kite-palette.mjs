// Translate the two original Kite palettes into shared appearance tokens.
// Apply this after interning layers so their IDs remain stable across imports.
const colors = {
  editor: '18191d f8fafc',
  chrome: '191a1e',
  side: '16171a 15161a',
  rail: '121315 131417 141518',
  surface: '1a1b1f 1d1e22',
  control: '212226 232428 202126 23252a 202125 f1f5f9 151f32',
  edge: '303238 2b2d32 36373d 393b41 33353a 253046 e2e8f0 e8edf4',
  border: '404148 393b42 3b3d44 3b3e46 585962 2a3549 d9dfea dce2ed 32343a 45464b 393a40',
  fg: 'e5e6e9 fafafa e8e9ee e7e7ec f3f4f6 0f172a ffffff eee',
  secondary: 'c2c4cb c6c8ce cacbd2 d6d7de c1cde0 334155 475569 c4c6cf bbbfc9 c6d4eb c8d3e9',
  muted: 'a2a6b1 aaadb6 aeb1bb 93949f 8999b1 607087 64748b 617086 738096 797c86 a2a5ae 898d98 8593ab 838a98',
  tint: '28211e 393431 302820 2c251d 26211f 402d1d 39436a 252951 dbe2ff eef2ff f8f9ff 201b1a',
  highlight: 'ffd1a6 ffac70 ff974d ffb179 ffb371 ffd7b8 918aff 393890 4942cc 4f46e5 958aff 8582ed 928aff ae6934 a5b4fc 8d6243',
  ink: '21170f 613312',
  positive: '70d7a2 107541 42bc8e',
  teal: '62d3c6 087569',
  warning: 'eac17c 905006 b5a287',
  negative: 'ff8582 bc2626',
  blue: '89b9ff 225db3',
  purple: 'c0a4ff 6931c7',
  'positive-bg': '182823 e8f9ef 142726 e3f8f4',
  'warning-bg': 'fff6df',
  'negative-bg': '302022 fef0f0',
  'blue-bg': 'edf5ff',
  'purple-bg': '262136 f2edff',
};
const palette = new Map(Object.entries(colors).flatMap(([token, list]) =>
  list.split(' ').map(hex => ['#' + hex, 'var(--' + token + ')'])));
export function themedLayers(source) {
  return source
    .replaceAll('--chrome:#191a1e;', '')
    .replaceAll('--ember:#ff974d;', '')
    .replaceAll('var(--navy)', 'var(--side)')
    .replaceAll('var(--accent)', 'var(--action)')
    .replaceAll('background-color:#ffffff', 'background-color:var(--surface)')
    .replaceAll('background-color:#ff974d', 'background-color:var(--action)')
    .replace(/(background-color:var\(--action\)[^}]*?)color:#ffffff/g, '$1color:var(--ink)')
    .replace(/(background-color:#(?:087f73|7535da)[^}]*?)color:#ffffff/g, '$1color:white')
    .replace(/stroke:#(?:fff|000000)\b/g, 'stroke:currentColor')
    // Solid status buttons retain their bright backgrounds and dark labels.
    .replace(/(background-color:)?(#[\da-f]+)/gi, (match, background, color) => {
      if (background && (color === '#62d3c6' || color === '#eac17c')) return match;
      return (background ?? '') + (palette.get(color) ?? color);
    });
}
