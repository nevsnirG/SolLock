/** The drawn pictures (components/Scene.astro). All of them are the same morning: the hero's sky, with the sun or the moon as the one light. */
export const SCENES = ['sea', 'night', 'gift', 'key', 'path', 'lock', 'lighthouse'] as const;

export type SceneName = (typeof SCENES)[number];
