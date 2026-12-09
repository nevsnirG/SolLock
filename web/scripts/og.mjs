// 1200×630 is the standard Open Graph image size.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import satori from 'satori';
import { MARK_COLOURS, markSvg } from '../src/lib/lockIcon.ts';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const out = join(here, '../public/og');
const font = (weight) => readFileSync(join(dirname(require.resolve('@fontsource/geist/package.json')), 'files', `geist-latin-${weight}-normal.woff`));

const fonts = [400, 500, 600].map((weight) => ({ name: 'Geist', data: font(weight), weight, style: 'normal' }));

// The dark theme's colours, copied from global.css: the cards match the home page's hero.
const BG = MARK_COLOURS.ink;
const INK = '#f6f5f1';
const INK_2 = '#cbccdd';
const SUN = MARK_COLOURS.sun;

const h = (type, style, ...children) => ({ type, props: { style: { display: 'flex', ...style }, children: children.flat() } });

function mark(size) {
  const svg = markSvg({ lock: MARK_COLOURS.paper });
  return { type: 'img', props: { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, width: size, height: size } };
}

/** A wrapped present in the sun colour, drawn from boxes, for the Christmas guide's card. */
function present() {
  const box = (style) => h('div', { position: 'absolute', ...style });
  return h(
    'div',
    { position: 'absolute', right: 84, top: 150, width: 236, height: 236 },
    box({ left: 18, top: 84, width: 200, height: 152, borderRadius: 14, background: 'rgba(247, 168, 35, 0.16)', border: `3px solid ${SUN}` }),
    box({ left: 0, top: 30, width: 236, height: 52, borderRadius: 12, background: 'rgba(247, 168, 35, 0.22)', border: `3px solid ${SUN}` }),
    box({ left: 103, top: 30, width: 30, height: 206, background: SUN }),
    box({ left: 68, top: 0, width: 46, height: 38, borderRadius: 23, border: `8px solid ${SUN}` }),
    box({ left: 122, top: 0, width: 46, height: 38, borderRadius: 23, border: `8px solid ${SUN}` }),
  );
}

/** Guides whose card says more than their heading: the kicker, a line under the heading, and a picture. */
const GUIDE_CARDS = {
  'crypto-christmas-gift': { kicker: 'A Christmas gift guide', sub: 'What to prepare, and what to put under the tree.', art: present(), titleMax: 760 },
};

function card({ kicker, title, sub, titleSize = 76, art, titleMax = 960 }) {
  return h(
    'div',
    {
      width: 1200 - 2 * 72,
      height: 630 - 2 * 60,
      boxSizing: 'content-box',
      background: BG,
      // The sun, then the rose and violet of the sky around it, as on the home page's hero.
      backgroundImage:
        'radial-gradient(circle at 86% 118%, rgba(247, 168, 35, 0.5) 0%, rgba(226, 112, 143, 0.24) 30%, rgba(106, 91, 214, 0.14) 48%, rgba(18, 21, 46, 0) 66%)',
      padding: '60px 72px',
      position: 'relative',
      flexDirection: 'column',
      justifyContent: 'space-between',
      fontFamily: 'Geist',
      color: INK,
    },
    h('div', { alignItems: 'center', gap: 14 }, mark(52), h('div', { fontSize: 36, fontWeight: 600, letterSpacing: -1.2 }, 'SolLock')),
    h(
      'div',
      { flexDirection: 'column', gap: 20, maxWidth: titleMax },
      h('div', { fontSize: 22, fontWeight: 500, color: SUN, letterSpacing: 0.2 }, kicker),
      h('div', { fontSize: titleSize, fontWeight: 600, lineHeight: 1.02, letterSpacing: (-3 * titleSize) / 76 }, title),
      sub ? h('div', { fontSize: 30, color: INK_2, lineHeight: 1.35 }, sub) : [],
    ),
    art ?? [],
  );
}

async function png(node) {
  const svg = await satori(node, { width: 1200, height: 630, fonts });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}

await initWasm(readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
mkdirSync(out, { recursive: true });

const images = {
  'default.png': card({
    kicker: 'A time lock for your own Solana',
    title: 'Imagine holding through the next cycle.',
    sub: 'Lock your Solana until a date you choose. Until then nobody can move it, not even you.',
  }),
  'custodian.png': card({
    kicker: 'Check it yourself',
    title: 'The custodian address nobody has a key for.',
    sub: 'Every SolLock lock names it. Here is how it is made.',
  }),
  'faq.png': card({
    kicker: 'Questions',
    title: 'Can I unlock early? No, and here is why.',
    sub: 'Lost keys, cost, gifts, and what happens if this site goes away.',
  }),
  'lock.png': card({
    kicker: 'Lock Solana',
    title: 'Pick an amount and a date. Sign once.',
    sub: 'Until the date nobody can move it, not even you. A test lock is free.',
  }),
  'about.png': card({
    kicker: 'About SolLock',
    title: 'Who runs it, how it earns, how to check it.',
    sub: 'Your Solana and your keys stay with you the whole time.',
  }),
  'learn.png': card({
    kicker: 'Guides',
    title: 'How a Solana time lock works.',
    sub: 'What a lock can do, what it cannot, and how to check one yourself.',
  }),
};
for (const [name, node] of Object.entries(images)) {
  writeFileSync(join(out, name), await png(node));
  console.log(`og/${name}`);
}

// One card per guide, carrying its heading, so a shared link shows which guide it is. A long heading is set smaller to stay within three lines.
const guides = join(here, '../src/content/learn');
rmSync(join(out, 'learn'), { recursive: true, force: true });
mkdirSync(join(out, 'learn'));
for (const file of readdirSync(guides).filter((name) => name.endsWith('.md'))) {
  const title = readFileSync(join(guides, file), 'utf8').match(/^title: "(.+)"$/m)?.[1];
  if (!title) throw new Error(`${file} has no title to put on its card.`);
  const titleSize = title.length <= 36 ? 76 : title.length <= 52 ? 68 : 60;
  const slug = file.slice(0, -3);
  writeFileSync(join(out, 'learn', `${slug}.png`), await png(card({ kicker: 'Guide', title, titleSize, ...GUIDE_CARDS[slug] })));
}
console.log(`og/learn: ${readdirSync(join(out, 'learn')).length} guides`);
