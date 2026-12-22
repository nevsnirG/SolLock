/** The trailer on the home page, for the player and for the structured data that describes it. */
export const TRAILER = {
  /** In public/media: the Worker serves that folder, because a browser asks for a video in parts. */
  film: '/media/sollock-trailer.mp4',
  seconds: 43,
  /** The day it went on the home page. */
  uploaded: new Date('2026-12-16'),
  name: 'SolLock: lock your Solana until a date you choose',
  description:
    'What SolLock does, in 43 seconds: pick an amount and a date, sign once in your own wallet, and the Solana network refuses every withdrawal until then.',
} as const;
