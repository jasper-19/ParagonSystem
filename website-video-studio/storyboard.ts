import { z } from 'zod';

export const format = { width: 1920, height: 1080, fps: 60, frames: 4500, proof: 780 } as const;

const asset = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9/_ .-]*\.[a-zA-Z0-9]+$/)
  .refine((value) => !value.split('/').some((segment) => !segment || segment === '..' || segment === '.'),
    'Use a local public asset path');
const frame = z.number().int().nonnegative();
const text = z.string().trim().min(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const coordinate = z.number().finite();
const fraction = z.number().min(0).max(1);
const point = z.tuple([fraction, fraction]);
const cameraPoint = z.tuple([coordinate, coordinate, z.number().min(0.65).max(2)]);
const audio = z.object({ src: asset, volume: z.number().min(0).max(1) }).strict();

const sceneSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  kind: z.enum(['intro', 'workflow', 'feature', 'devices', 'insights', 'outro']),
  frames: frame.positive(),
  eyebrow: text,
  title: text,
  description: text.optional(),
  asset: asset.optional(),
  media: z.enum(['image', 'video']).optional(),
  startFrom: frame.optional(),
  devices: z.object({ desktop: asset, tablet: asset, mobile: asset }).strict().optional(),
  camera: z.object({
    from: cameraPoint, to: cameraPoint, ease: z.enum(['linear', 'smooth', 'cinematic']),
  }).strict().optional(),
  pointer: z.object({ from: point, to: point, clickFrame: frame }).strict().optional(),
  metrics: z.array(z.object({
    label: text, value: z.number().finite().nonnegative(),
    visual: z.enum(['number', 'bar']).optional(), unit: text.optional(),
  }).strict()).min(1).max(5).optional(),
  notification: text.optional(),
  caption: text.optional(),
  audio: z.object({ src: asset, startFrame: frame }).strict().optional(),
  effects: z.array(audio.extend({ frame })).optional(),
}).strict().superRefine((scene, context) => {
  const issue = (path: string, message: string) => context.addIssue({ code: 'custom', path: [path], message });
  if ((scene.kind === 'workflow' || scene.kind === 'feature') && !scene.asset) issue('asset', 'Capture is required');
  if (scene.media === 'video' && !scene.asset) issue('asset', 'Video is required');
  if (scene.startFrom !== undefined && scene.media !== 'video') issue('startFrom', 'Requires video media');
  if (scene.kind === 'devices' && !scene.devices) issue('devices', 'All three captures are required');
  if (scene.kind === 'insights' && !scene.metrics) issue('metrics', 'Supply sourced metrics');
  const bars = scene.metrics?.filter(({ visual }) => visual === 'bar') ?? [];
  if (bars.length && (!bars[0].unit || bars.some(({ unit }) => unit !== bars[0].unit))) {
    issue('metrics', 'Chart bars require a common explicit unit');
  }
  if (scene.pointer && scene.pointer.clickFrame >= scene.frames) issue('pointer', 'Click must occur inside the scene');
  if (scene.audio && scene.audio.startFrame >= scene.frames) issue('audio', 'Narration must begin inside the scene');
  if (scene.effects?.some((effect) => effect.frame >= scene.frames)) issue('effects', 'Effects must start inside the scene');
});

const projectSchema = z.object({
  name: text,
  brand: z.object({ navy: color, honey: color, ink: color, paper: color, displayFont: text, bodyFont: text }).strict(),
  intensity: z.number().min(0).max(1),
  music: audio.optional(),
  scenes: z.array(sceneSchema).min(1),
}).strict().superRefine(({ scenes }, context) => {
  if (scenes.reduce((sum, scene) => sum + scene.frames, 0) !== format.frames) {
    context.addIssue({ code: 'custom', path: ['scenes'], message: 'Scene frame counts must total 4500' });
  }
  if (new Set(scenes.map(({ id }) => id)).size !== scenes.length) {
    context.addIssue({ code: 'custom', path: ['scenes'], message: 'Scene IDs must be unique' });
  }
});

export type Scene = z.infer<typeof sceneSchema>;
export type Project = z.infer<typeof projectSchema>;

export function parseProject(input: unknown): Project {
  return projectSchema.parse(input);
}

export function sequenceScenes(scenes: Scene[]) {
  let from = 0;
  return scenes.map((scene) => {
    const start = from;
    from += scene.frames;
    return { scene, from: start };
  });
}
