import { guides } from './docs-content';
import { appearance } from './theme';
import { app, create, notify, openPanel, panel } from './ui';
import { notFound } from './not-found';
import icons from './icons.json';
import './docs.css';

function href(guide: (typeof guides)[number]) {
  return '/docs' + (guide.slug ? '/' + guide.slug : '');
}

function showDocs() {
  const index = guides.findIndex((g) => href(g) === location.pathname);
  if (index === -1) return notFound();
  const guide = guides[index];
  document.title = guide.title + ' · SoroBox Docs';
  const { logo, toggle } = appearance(false);
  app.className = 'docs';
  app.innerHTML = `
 <header class="docs-head">
 <a href="/" aria-label="SoroBox home" class="docs-brand">SoroBox</a><a href="/docs" class="docs-home">Docs</a>
 <button class="docs-search" aria-label="Search documentation">${icons.search}<span>Search documentation</span><kbd>Ctrl K</kbd></button>
 <div class="docs-tools"><a href="/sandbox">Open sandbox ${icons['arrow-up-right']}</a></div></header>
 <div class="docs-frame">
 <button class="docs-menu" aria-expanded="false" aria-controls="doc-guide">${icons['panel-left']} Guides ${icons['chevron-down']}</button>
 <nav id="doc-guide" aria-label="Documentation">
 ${guides.map((g, i) => `${g.group !== guides[i - 1]?.group ? '<b>' + g.group + '</b>' : ''}<a href="${href(g)}" ${i === index ? 'aria-current="page"' : ''}>${g.title}</a>`).join('')}
 <a class="docs-github" href="https://github.com/r0bops/SoroBox">GitHub ${icons['arrow-up-right']}</a></nav>
 <article class="doc-body">
 <div class="doc-crumb"><a href="/docs">Docs</a> ${icons['chevron-right']} ${guide.group}</div>
 <h1>${guide.title}</h1><p class="doc-lead">${guide.summary}</p>
 ${guide.topics.map(([id, title, html]) => `<section id="${id}"><h2><a href="#${id}">${title}</a></h2>${html}</section>`).join('')}
 <div class="doc-pager">${[index - 1, index + 1].map((i) => (guides[i] ? `<a href="${href(guides[i])}"><span>${i < index ? '← Previous' : 'Next →'}</span>${guides[i].title}</a>` : '<span></span>')).join('')}</div></article>
 <nav class="doc-index" aria-label="On this page"><b>On this page</b>${guide.topics.map(([id, title]) => `<a href="#${id}">${title}</a>`).join('')}</nav></div>`;
  app.querySelector('.docs-brand')!.prepend(logo);
  app.querySelector('.docs-tools')!.prepend(toggle);
  for (const icon of app.querySelectorAll<HTMLElement>('[data-icon]'))
    icon.innerHTML = icons[icon.dataset.icon as keyof typeof icons];
  const menu = app.querySelector<HTMLButtonElement>('.docs-menu')!;
  menu.onclick = () =>
    menu.setAttribute('aria-expanded', String(menu.getAttribute('aria-expanded') !== 'true'));
  for (const pre of app.querySelectorAll('pre')) {
    const code = pre.textContent!;
    const copy = create('button', 'Copy');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(code);
        copy.textContent = 'Copied';
        setTimeout(() => (copy.textContent = 'Copy'), 1600);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(pre);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
        notify('Command selected. Copy it with Ctrl or ⌘ C.');
      }
    };
    const wrap = create('div');
    wrap.className = 'doc-code';
    pre.replaceWith(wrap);
    wrap.append(pre, copy);
  }
  const search = () => {
    if (panel.open) return;
    openPanel('Search documentation');
    const input = create('input');
    input.type = 'search';
    input.placeholder = 'Search guides, errors and commands';
    input.setAttribute('aria-label', 'Search guides');
    const list = create('div');
    list.className = 'doc-results';
    const count = create('small');
    count.setAttribute('role', 'status');
    const items = guides.flatMap((g) =>
      g.topics.map(([id, title, body]) => {
        const source = create('div');
        source.innerHTML = body;
        return {
          label: g.title,
          title,
          url: href(g) + '#' + id,
          text: [g.title, g.summary, title, source.textContent].join(' ').toLowerCase(),
        };
      }),
    );
    function update() {
      const q = input.value.toLowerCase().trim().split(/\s+/);
      list.replaceChildren();
      const matches = items.filter((item) => q.every((word) => item.text.includes(word)));
      count.textContent = matches.length
        ? matches.length + ' sections'
        : 'No results. Try “worker”, “WASM” or “timeout”.';
      for (const match of matches) {
        const link = create('a');
        link.href = match.url;
        link.append(create('small', match.label), create('b', match.title));
        link.onclick = () => panel.close();
        list.append(link);
      }
    }
    input.oninput = update;
    input.onkeydown = (e) => {
      if (e.key === 'Enter') list.querySelector('a')?.click();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        list.querySelector('a')?.focus();
      }
    };
    list.onkeydown = (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const target = e.target as HTMLElement;
      (
        (e.key === 'ArrowDown'
          ? target.nextElementSibling
          : (target.previousElementSibling ?? input)) as HTMLElement | null
      )?.focus();
    };
    panel.append(input, count, list);
    update();
    input.focus();
  };
  app.querySelector<HTMLButtonElement>('.docs-search')!.onclick = search;
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      search();
    }
    if (e.key === 'Escape') menu.setAttribute('aria-expanded', 'false');
  });
  const sections = [...app.querySelectorAll('article section')];
  const links = app.querySelectorAll('.doc-index a');
  function highlight() {
    const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    const active = end
      ? sections.length - 1
      : Math.max(
          0,
          sections.findLastIndex((el) => el.getBoundingClientRect().top <= 128),
        );
    links.forEach((link, i) =>
      i === active ? link.setAttribute('aria-current', 'location') : link.removeAttribute('aria-current'),
    );
  }
  window.addEventListener('scroll', highlight, { passive: true });
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  highlight();
}
showDocs();
