import type { SceneName } from './scenes.ts';

/** The parts of the learn page, in the order they appear, each with its picture. Each guide names one in its frontmatter. */
export const GUIDE_SECTIONS = [
  { id: 'start', scene: 'path', title: 'New to Solana', intro: 'Start here if crypto is new to you: what Solana is, how to buy it, and how to keep hold of it.' },
  { id: 'lock', scene: 'lock', title: 'How a lock works', intro: 'From making a lock to the day it opens, and why the date holds until then.' },
  { id: 'gifts', scene: 'gift', title: 'Gifts', intro: 'A lock that belongs to someone else from the start, to open on a day that matters to them.' },
  { id: 'details', scene: 'lighthouse', title: 'Risks and details', intro: 'What can go wrong, the deposit every lock holds, and how other blockchains lock coins.' },
] as const satisfies readonly { id: string; scene: SceneName; title: string; intro: string }[];

export type GuideSection = (typeof GUIDE_SECTIONS)[number];

/** Guides whose subject has a picture of its own. Every other guide shows the picture of its section. */
export const GUIDE_SCENES: Readonly<Record<string, SceneName>> = {
  'is-it-safe-to-connect-a-crypto-wallet': 'lighthouse',
  'hold-solana-long-term': 'key',
  'stop-selling-crypto-in-a-dip': 'sea',
  'what-does-hodl-mean': 'night',
  'verify-solana-lock-on-chain': 'lighthouse',
  'withdraw-solana-stake-account-after-lockup': 'key',
  'crypto-time-capsule': 'night',
};

/** The picture at the top of a guide. */
export function sceneFor(guide: { id: string; data: { section: string } }): SceneName {
  const own = GUIDE_SCENES[guide.id];
  if (own) return own;
  const section = GUIDE_SECTIONS.find((candidate) => candidate.id === guide.data.section);
  if (!section) throw new Error(`"${guide.data.section}" is not a section of the learn page.`);
  return section.scene;
}

/**
 * Guides sorted by `order` and cut into their sections. A section whose guides do not follow each other
 * would show up twice on the page, so that is refused.
 */
export function bySection<Guide extends { data: { order: number; section: string } }>(guides: readonly Guide[]): { section: GuideSection; guides: Guide[] }[] {
  const groups: { section: GuideSection; guides: Guide[] }[] = [];
  for (const guide of [...guides].sort((a, b) => a.data.order - b.data.order)) {
    const last = groups.at(-1);
    if (last?.section.id === guide.data.section) {
      last.guides.push(guide);
      continue;
    }
    const section = GUIDE_SECTIONS.find((candidate) => candidate.id === guide.data.section);
    if (!section) throw new Error(`"${guide.data.section}" is not a section of the learn page.`);
    if (groups.some((group) => group.section.id === section.id)) throw new Error(`The guides of "${section.title}" do not follow each other in order.`);
    groups.push({ section, guides: [guide] });
  }
  return groups;
}
