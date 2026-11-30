import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { format, parseProject, sequenceScenes } from '../storyboard';

const require = createRequire(import.meta.url);

function run(args: string[]) {
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, REMOTION_TELEMETRY_DISABLED: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command failed (${result.status ?? result.signal}): ${args[0]}`);
}

async function main() {
  const [mode, path = 'project.paragon.json', unexpected] = process.argv.slice(2);
  if ((mode !== 'proof' && mode !== 'full') || unexpected) {
    throw new Error('Usage: tsx scripts/export.ts <proof|full> [project.json]');
  }
  const project = parseProject(JSON.parse(await readFile(path, 'utf8')));
  const outputDirectory = resolve('out');
  const expectedFrames = mode === 'proof' ? format.proof : format.frames;
  const output = join(outputDirectory, mode === 'proof' ? 'PARAGON-motion-proof.mp4' : 'PARAGON-launch-demo.mp4');
  const activeScenes = sequenceScenes(project.scenes).filter(({ from }) => from < expectedFrames);

  const assets = [project.music?.src];
  for (const { scene } of activeScenes) {
    assets.push(scene.asset, scene.audio?.src, ...Object.values(scene.devices ?? {}));
    assets.push(...(scene.effects ?? []).map(({ src }) => src));
  }
  const missing = [...new Set(assets.filter((asset): asset is string => !!asset))]
    .filter((asset) => !existsSync(resolve('public', asset)));
  if (missing.length) throw new Error(`Missing public assets: ${missing.join(', ')}. Run capture and narrate or provide your own files.`);

  await mkdir(outputDirectory, { recursive: true });
  const temporary = await mkdtemp(join(outputDirectory, '.render-'));
  try {
    const props = join(temporary, 'props.json');
    const rendered = join(temporary, 'video.mp4');
    await writeFile(props, JSON.stringify({ project }));
    const cliPackage = require.resolve('@remotion/cli/package.json');
    const { bin } = JSON.parse(await readFile(cliPackage, 'utf8')) as { bin: string | { remotion: string } };
    const cli = resolve(dirname(cliPackage), typeof bin === 'string' ? bin : bin.remotion);
    const args = [cli, 'render', 'src/index.ts', 'ProductDemo', rendered, '--codec=h264',
      '--pixel-format=yuv420p', '--crf=19', '--x264-preset=fast', '--props=' + props,
      '--concurrency=' + (process.env.STUDIO_CONCURRENCY ?? '2'), '--log=warn'];
    if (mode === 'proof') args.push('--frames=0-' + (expectedFrames - 1));
    if (process.env.STUDIO_BROWSER) args.push('--browser-executable=' + process.env.STUDIO_BROWSER);
    run(args);
    const hasAudio = !!project.music || activeScenes.some(({ scene: { audio, effects }, from }) =>
      (audio && from + audio.startFrame < expectedFrames)
      || effects?.some(({ frame }) => from + frame < expectedFrames));
    run(['--import', 'tsx', 'scripts/verify.ts', rendered, String(expectedFrames),
      ...(hasAudio ? ['--require-audio'] : [])]);
    await rename(rendered, output);
    console.log(`Saved ${output}`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
