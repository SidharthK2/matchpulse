import { open, stat } from "node:fs/promises";
import path from "node:path";
import { execFileAsync, outputDir, readStoryboard } from "./shared";

interface ProbeStream {
  codec_type: "video" | "audio";
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  avg_frame_rate?: string;
  duration?: string;
  profile?: string;
  sample_rate?: string;
  channels?: number;
}

interface ProbeResult {
  streams: ProbeStream[];
  format: { duration?: string; size?: string };
}

function frameRate(value = "0/1"): number {
  const [numerator, denominator] = value.split("/").map(Number);
  return denominator ? numerator / denominator : 0;
}

interface LoudnessMeasurement {
  input_i: string;
  input_tp: string;
}

function extractLoudness(stderr: string): LoudnessMeasurement {
  const start = stderr.lastIndexOf("{\n");
  const end = stderr.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("FFmpeg did not return a loudness measurement.");
  }
  return JSON.parse(stderr.slice(start, end + 1)) as LoudnessMeasurement;
}

const finalVideo = path.join(outputDir, "matchpulse-demo.mp4");
const storyboard = await readStoryboard();
const file = await stat(finalVideo);
const { stdout } = await execFileAsync("ffprobe", [
  "-v",
  "error",
  "-show_streams",
  "-show_format",
  "-of",
  "json",
  finalVideo,
]);
const probe = JSON.parse(stdout) as ProbeResult;
const video = probe.streams.find((stream) => stream.codec_type === "video");
const audio = probe.streams.find((stream) => stream.codec_type === "audio");
const duration = Number(probe.format.duration);
const fps = frameRate(video?.avg_frame_rate);
const videoStreams = probe.streams.filter(
  (stream) => stream.codec_type === "video"
);
const audioStreams = probe.streams.filter(
  (stream) => stream.codec_type === "audio"
);

const head = Buffer.alloc(Math.min(file.size, 2 * 1024 * 1024));
const handle = await open(finalVideo, "r");
await handle.read(head, 0, head.length, 0);
await handle.close();
const moovPosition = head.indexOf("moov");
const mdatPosition = head.indexOf("mdat");

const failures: string[] = [];
const check = (condition: boolean, message: string) => {
  if (!condition) failures.push(message);
};

check(!!video, "missing video stream");
check(!!audio, "missing audio stream");
check(videoStreams.length === 1, `found ${videoStreams.length} video streams`);
check(audioStreams.length === 1, `found ${audioStreams.length} audio streams`);
check(
  probe.streams.length === 2,
  `found ${probe.streams.length} total streams`
);
check(video?.codec_name === "h264", `video codec is ${video?.codec_name}`);
check(audio?.codec_name === "aac", `audio codec is ${audio?.codec_name}`);
check(audio?.profile === "LC", `audio profile is ${audio?.profile}`);
check(
  video?.width === storyboard.width && video?.height === storyboard.height,
  `resolution is ${video?.width}x${video?.height}`
);
check(video?.pix_fmt === "yuv420p", `pixel format is ${video?.pix_fmt}`);
check(Math.abs(fps - storyboard.fps) < 0.01, `frame rate is ${fps}`);
check(
  Math.abs(duration - storyboard.durationSeconds) <= 1 / storyboard.fps + 0.01,
  `duration is ${duration.toFixed(3)}s`
);
check(audio?.sample_rate === "48000", `audio rate is ${audio?.sample_rate}`);
check(audio?.channels === 2, `audio has ${audio?.channels} channels`);
check(
  Number(audio?.duration) >= 103 && Number(audio?.duration) <= 105.1,
  `audio duration is ${audio?.duration}s`
);
check(file.size > 2 * 1024 * 1024, "file is unexpectedly small");
check(
  moovPosition > 0 && (mdatPosition === -1 || moovPosition < mdatPosition),
  "MP4 is not optimized for fast-start playback"
);

await execFileAsync(
  "ffmpeg",
  ["-v", "error", "-i", finalVideo, "-f", "null", "-"],
  { maxBuffer: 10 * 1024 * 1024 }
);

const loudnessPass = await execFileAsync(
  "ffmpeg",
  [
    "-hide_banner",
    "-nostats",
    "-i",
    finalVideo,
    "-map",
    "0:a:0",
    "-af",
    "loudnorm=I=-16:LRA=7:TP=-1.5:print_format=json",
    "-f",
    "null",
    "-",
  ],
  { maxBuffer: 10 * 1024 * 1024 }
);
const loudness = extractLoudness(loudnessPass.stderr);
const integratedLufs = Number(loudness.input_i);
const truePeak = Number(loudness.input_tp);
check(
  integratedLufs >= -16.5 && integratedLufs <= -15.5,
  `integrated loudness is ${integratedLufs.toFixed(2)} LUFS`
);
check(truePeak <= -1, `true peak is ${truePeak.toFixed(2)} dBTP`);

if (failures.length > 0) {
  throw new Error(`Video QA failed:\n- ${failures.join("\n- ")}`);
}

console.log(
  [
    "Video QA passed",
    `${video?.width}x${video?.height}`,
    `${fps.toFixed(2)} fps`,
    `${duration.toFixed(2)}s`,
    `${video?.codec_name}/${video?.pix_fmt}`,
    `${audio?.codec_name} ${audio?.sample_rate}Hz stereo`,
    `${integratedLufs.toFixed(2)} LUFS`,
    `${truePeak.toFixed(2)} dBTP`,
    `${(file.size / 1024 / 1024).toFixed(1)} MB`,
  ].join(" · ")
);
