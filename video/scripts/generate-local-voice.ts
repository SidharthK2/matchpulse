import path from "node:path";
import {
  approximateCaptions,
  ensureGeneratedDirectories,
  execFileAsync,
  generatedDir,
  mediaDurationSeconds,
  narrationPath,
  readNarration,
  readStoryboard,
  writeJson,
} from "./shared";

const targetDurationSeconds = 103;
const voice = process.env.MATCHPULSE_LOCAL_VOICE ?? "Daniel";
const initialRate = Number(process.env.MATCHPULSE_LOCAL_RATE ?? "143");

async function renderAtRate(rate: number): Promise<number> {
  const aiff = path.join(generatedDir, "narration-local.aiff");
  const wav = path.join(generatedDir, "narration.wav");

  await execFileAsync("say", [
    "-v",
    voice,
    "-r",
    String(rate),
    "-f",
    narrationPath,
    "-o",
    aiff,
  ]);
  await execFileAsync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    aiff,
    "-ar",
    "48000",
    "-ac",
    "2",
    wav,
  ]);
  return mediaDurationSeconds(wav);
}

await ensureGeneratedDirectories();
let rate = initialRate;
let duration = await renderAtRate(rate);

if (Math.abs(duration - targetDurationSeconds) > 1.5) {
  rate = Math.max(
    110,
    Math.min(190, Math.round((rate * duration) / targetDurationSeconds))
  );
  duration = await renderAtRate(rate);
}

const narration = await readNarration();
const storyboard = await readStoryboard();
const paragraphs = narration.split(/\n\s*\n/);
const captions = approximateCaptions(paragraphs, storyboard.scenes);

await writeJson(path.join(generatedDir, "captions.json"), captions);
await writeJson(path.join(generatedDir, "audio.json"), {
  source: "macOS say preview",
  voice,
  rate,
  durationSeconds: duration,
  file: "narration.wav",
});

console.log(
  `Generated ${duration.toFixed(
    2
  )}s preview narration with ${voice} at ${rate} wpm.`
);
