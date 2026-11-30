import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const fps = 60;
const width = 1920;
const height = 1080;

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_frames?: string;
  duration?: string;
}

interface ProbeResult {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string };
}

function executable(override: string | undefined, packageName: string): string {
  if (override) return override;
  const installer: unknown = require(packageName);
  if (!installer || typeof installer !== 'object' || !('path' in installer) || typeof installer.path !== 'string') {
    throw new Error(`Cannot resolve the executable from ${packageName}.`);
  }
  return installer.path;
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function verifyRate(rate: string | undefined): boolean {
  if (!rate) return false;
  const match = /^(\d+)\/(\d+)$/.exec(rate);
  if (!match) return false;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  return denominator > 0 && numerator === fps * denominator;
}

function durationMatches(value: string | undefined, expected: number): boolean {
  return value !== undefined && Math.abs(Number(value) - expected) <= 1 / fps;
}

function verify(input: string, expectedFrames: number, requireAudio: boolean): void {
  const file = resolve(input);
  if (extname(file).toLowerCase() !== '.mp4' || !statSync(file).isFile()) {
    throw new Error('Expected an MP4 file.');
  }

  const ffprobe = executable(process.env.FFPROBE_PATH, '@ffprobe-installer/ffprobe');
  const ffmpeg = executable(process.env.FFMPEG_PATH, '@ffmpeg-installer/ffmpeg');
  // ffprobe emits this fixed JSON shape for the selected entries.
  const result = JSON.parse(run(ffprobe, [
    '-v', 'error', '-show_entries',
    'format=format_name,duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,nb_frames,duration',
    '-of', 'json', file,
  ])) as ProbeResult;
  const video = result.streams?.filter((stream) => stream.codec_type === 'video') ?? [];
  const [stream] = video;
  const audio = result.streams?.filter((candidate) => candidate.codec_type === 'audio') ?? [];
  const expectedDuration = expectedFrames / fps;

  if (!result.format?.format_name?.split(',').includes('mp4')) throw new Error('Expected an MP4 container.');
  if (video.length !== 1 || !stream) throw new Error('Expected exactly one video stream.');
  if (stream.codec_name !== 'h264' || stream.width !== width || stream.height !== height) {
    throw new Error(`Expected H.264 ${width}×${height}; found ${stream.codec_name} ${stream.width}×${stream.height}.`);
  }
  if (!verifyRate(stream.avg_frame_rate) || !verifyRate(stream.r_frame_rate)) {
    throw new Error(`Expected ${fps} fps; found ${stream.avg_frame_rate} average and ${stream.r_frame_rate} nominal.`);
  }
  if (Number(stream.nb_frames) !== expectedFrames) throw new Error(`Expected ${expectedFrames} frames; found ${stream.nb_frames}.`);
  if (!durationMatches(stream.duration, expectedDuration) || !durationMatches(result.format.duration, expectedDuration)) {
    throw new Error(`Expected ${expectedDuration}s; found ${stream.duration}s video and ${result.format.duration}s container.`);
  }
  if (requireAudio && audio.length !== 1) throw new Error('Expected exactly one audio stream.');

  // Passthrough timestamps keep the decoder from duplicating frames during verification.
  const progress = run(ffmpeg, [
    '-hide_banner', '-v', 'error', '-xerror', '-nostats', '-progress', 'pipe:1',
    '-i', file, '-map', '0:v:0', '-map', '0:a?', '-vsync', '0', '-f', 'null', '-',
  ]);
  const decoded = [...progress.matchAll(/^frame=(\d+)\s*$/gm)].at(-1)?.[1];
  if (!/^progress=end\s*$/m.test(progress) || Number(decoded) !== expectedFrames) {
    throw new Error(`Expected a complete decode of ${expectedFrames} frames; decoded ${decoded ?? 'an unknown number'}.`);
  }

  console.log(`Verified ${file}`);
  console.log(`H.264 MP4, ${width}×${height}, ${fps} fps, ${expectedFrames} frames, ${expectedDuration}s, ${audio.length} audio stream(s).`);
}

try {
  const [file, ...options] = process.argv.slice(2);
  const numeric = options.filter((option) => option !== '--require-audio');
  const expectedFrames = numeric.length === 0 ? 4500 : Number(numeric[0]);
  if (!file || options.length > 2 || numeric.length > 1 || !Number.isSafeInteger(expectedFrames) || expectedFrames < 1) {
    throw new Error('Usage: tsx scripts/verify.ts <output.mp4> [expectedFrames=4500] [--require-audio]');
  }
  verify(file, expectedFrames, options.includes('--require-audio'));
} catch (error) {
  console.error(`Export verification failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
