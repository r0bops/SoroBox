import { create, openPanel, option, panel } from './ui';
import { activity, resetWalkthrough, type Go } from './workflows';
import { demo } from './demo';

const sections: [string, string, number[]][] = [
  ['Workspace', 'Start here', [36, 26, 25, 35]],
  ['Oracle price shock', 'Editor & evidence', [1, 2, 3, 4, 5, 37, 38, 39, 40]],
  ['Contracts', 'Library & compatibility', [16, 17, 18, 19, 20, 34]],
  ['Environments', 'Runtime lifecycle', [21, 22, 23, 24]],
  ['Integrations', 'Packages & signers', [27, 28, 29, 15]],
  ['Scenarios', 'Authoring & rerun', [30, 6, 33, 32]],
  ['Run inspector', 'History & comparison', [11, 7, 8, 9, 31]],
  ['Outcomes', 'Escrow & failure states', [13, 12, 14, 10]],
];

export function designMap(
  go: Go,
  title: (id: number) => string,
  desktopRoutes: number[],
  navigate: (layout: 'desktop' | 'workbench', id: number) => void,
) {
  openPanel(
    'Design map',
    'Open a screen in either layout. The preview uses mock services for worker and network actions.',
  );
  panel.classList.add('design-map');
  const nav = create('nav');
  nav.append(
    option('Mock activity', () => activity(go), String(demo.events.length)),
    option('Restart walkthrough', () => resetWalkthrough(go)),
  );
  panel.append(nav);
  const grid = create('section');
  for (const [name, subtitle, ids] of sections) {
    const group = create('article');
    group.append(create('small', subtitle), create('h3', name));
    for (const id of ids) {
      const row = create('div');
      const label = id === 20 ? 'Rejected WASM' : id === 19 ? 'Compatible WASM' : title(id);
      row.append(create('span', label));
      for (const layout of ['workbench', 'desktop'] as const) {
        const number = layout === 'desktop' ? desktopRoutes.indexOf(id) : id;
        if (number < 1) continue;
        const button = option((layout === 'desktop' ? 'D' : 'W') + String(number).padStart(2, '0'), () =>
          navigate(layout, number),
        );
        button.title = (layout === 'desktop' ? 'Desktop' : 'Workbench') + ' · ' + label;
        button.setAttribute('aria-label', button.title);
        row.append(button);
      }
      group.append(row);
    }
    grid.append(group);
  }
  panel.append(grid);
}
