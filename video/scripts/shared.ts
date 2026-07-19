import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export const execFileAsync = promisify(execFile);

export const videoRoot = path.resolve(import.meta.dirname, "..");
export const repoRoot = path.resolve(videoRoot, "..");
export const generatedDir = path.join(videoRoot, "public", "generated");
export const rawDir = path.join(videoRoot, "raw");
export const outputDir = path.join(videoRoot, "out");
export const narrationPath = path.join(videoRoot, "script", "narration.txt");
export const storyboardPath = path.join(videoRoot, "script", "storyboard.json");

export interface CaptionCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface StoryboardScene {
  id: string;
  from: number;
  to: number;
  headline: string;
}

export interface Storyboard {
  title: string;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  scenes: StoryboardScene[];
}

export async function ensureGeneratedDirectories(): Promise<void> {
  await Promise.all([
    mkdir(generatedDir, { recursive: true }),
    mkdir(rawDir, { recursive: true }),
    mkdir(outputDir, { recursive: true }),
  ]);
}

export async function readNarration(): Promise<string> {
  return (await readFile(narrationPath, "utf8")).trim();
}

export async function readStoryboard(): Promise<Storyboard> {
  return JSON.parse(await readFile(storyboardPath, "utf8")) as Storyboard;
}

export async function writeJson(
  destination: string,
  value: unknown
): Promise<void> {
  await writeFile(destination, `${JSON.stringify(value, null, 2)}\n`);
}

export async function mediaDurationSeconds(file: string): Promise<number> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    file,
  ]);
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration)) {
    throw new Error(`Could not read media duration for ${file}`);
  }
  return duration;
}

export function approximateCaptions(
  paragraphs: string[],
  scenes: StoryboardScene[],
  leadMs = 500
): CaptionCue[] {
  if (paragraphs.length !== scenes.length) {
    throw new Error(
      `Narration has ${paragraphs.length} paragraphs but storyboard has ${scenes.length} scenes`
    );
  }

  return paragraphs.flatMap((paragraph, sceneIndex) => {
    const scene = scenes[sceneIndex];
    const words = paragraph.split(/\s+/);
    const groups: string[] = [];

    for (let i = 0; i < words.length; ) {
      let take = Math.min(7, words.length - i);
      if (words.length - (i + take) > 0 && words.length - (i + take) < 4) {
        take -= 2;
      }
      groups.push(words.slice(i, i + take).join(" "));
      i += take;
    }

    const totalWeight = groups.reduce((sum, group) => sum + group.length, 0);
    const sceneStart = scene.from * 1000 + (sceneIndex === 0 ? leadMs : 0);
    const sceneEnd = scene.to * 1000 - 180;
    const sceneDuration = sceneEnd - sceneStart;
    let consumed = 0;

    return groups.map((text) => {
      const startMs = sceneStart + (consumed / totalWeight) * sceneDuration;
      consumed += text.length;
      const endMs = sceneStart + (consumed / totalWeight) * sceneDuration;
      return {
        startMs: Math.round(startMs),
        endMs: Math.round(Math.max(startMs + 500, endMs)),
        text,
      };
    });
  });
}
