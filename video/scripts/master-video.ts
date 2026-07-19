import { stat } from "node:fs/promises";
import path from "node:path";
import { ensureGeneratedDirectories, execFileAsync, outputDir } from "./shared";

interface LoudnessMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

const rawVideo = path.join(outputDir, "matchpulse-demo-raw.mp4");
const finalVideo = path.join(outputDir, "matchpulse-demo.mp4");
const loudnessTarget = "I=-16:LRA=7:TP=-1.5";

function extractMeasurement(stderr: string): LoudnessMeasurement {
  const start = stderr.lastIndexOf("{\n");
  const end = stderr.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("FFmpeg did not return a loudness measurement.");
  }
  return JSON.parse(stderr.slice(start, end + 1)) as LoudnessMeasurement;
}

await ensureGeneratedDirectories();
await stat(rawVideo);

const measurementPass = await execFileAsync(
  "ffmpeg",
  [
    "-hide_banner",
    "-nostats",
    "-i",
    rawVideo,
    "-map",
    "0:a:0",
    "-af",
    `loudnorm=${loudnessTarget}:print_format=json`,
    "-f",
    "null",
    "-",
  ],
  { maxBuffer: 10 * 1024 * 1024 }
);
const measured = extractMeasurement(measurementPass.stderr);
const normalization = [
  `loudnorm=${loudnessTarget}`,
  `measured_I=${measured.input_i}`,
  `measured_TP=${measured.input_tp}`,
  `measured_LRA=${measured.input_lra}`,
  `measured_thresh=${measured.input_thresh}`,
  `offset=${measured.target_offset}`,
  "linear=true",
  "print_format=summary",
].join(":");

await execFileAsync(
  "ffmpeg",
  [
    "-y",
    "-hide_banner",
    "-i",
    rawVideo,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-vf",
    "scale=in_range=auto:out_range=tv,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "18",
    "-profile:v",
    "high",
    "-level:v",
    "4.1",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-fps_mode",
    "cfr",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-af",
    normalization,
    "-c:a",
    "aac",
    "-profile:a",
    "aac_low",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-t",
    "105",
    "-movflags",
    "+faststart",
    "-metadata",
    "title=MatchPulse — Autonomous Prediction Markets",
    finalVideo,
  ],
  { maxBuffer: 10 * 1024 * 1024 }
);

const sizeMb = (await stat(finalVideo)).size / 1024 / 1024;
console.log(
  `Mastered ${path.basename(finalVideo)} (${sizeMb.toFixed(
    1
  )} MB, -16 LUFS target).`
);
