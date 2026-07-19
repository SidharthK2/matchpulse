import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type CaptionCue,
  ensureGeneratedDirectories,
  execFileAsync,
  generatedDir,
  mediaDurationSeconds,
  readNarration,
  writeJson,
} from "./shared";

interface Alignment {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}

interface ElevenLabsResponse {
  audio_base64: string;
  alignment?: Alignment | null;
  normalized_alignment?: Alignment | null;
}

interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

function alignmentToWords(alignment: Alignment, leadMs: number): TimedWord[] {
  const words: TimedWord[] = [];
  let text = "";
  let startMs = 0;
  let endMs = 0;

  const flush = () => {
    const trimmed = text.trim();
    if (trimmed) words.push({ text: trimmed, startMs, endMs });
    text = "";
  };

  alignment.characters.forEach((character, index) => {
    if (!text && !/\s/.test(character)) {
      startMs = alignment.character_start_times_seconds[index] * 1000 + leadMs;
    }
    if (/\s/.test(character)) {
      flush();
      return;
    }
    text += character;
    endMs = alignment.character_end_times_seconds[index] * 1000 + leadMs;
  });
  flush();
  return words;
}

function wordsToCaptions(words: TimedWord[]): CaptionCue[] {
  const captions: CaptionCue[] = [];
  let group: TimedWord[] = [];

  const flush = () => {
    if (group.length === 0) return;
    captions.push({
      startMs: Math.round(group[0].startMs),
      endMs: Math.round(group[group.length - 1].endMs + 120),
      text: group.map((word) => word.text).join(" "),
    });
    group = [];
  };

  for (const word of words) {
    const projectedDuration = group.length ? word.endMs - group[0].startMs : 0;
    const projectedLength =
      group.reduce((sum, item) => sum + item.text.length + 1, 0) +
      word.text.length;

    if (
      group.length >= 7 ||
      (group.length >= 4 && projectedDuration > 2800) ||
      (group.length >= 4 && projectedLength > 48)
    ) {
      flush();
    }
    group.push(word);
    if (/[.!?]$/.test(word.text) && group.length >= 4) flush();
  }
  flush();
  return captions;
}

function retimeWords(
  words: TimedWord[],
  leadMs: number,
  tempo: number
): TimedWord[] {
  if (tempo === 1) return words;
  return words.map((word) => ({
    ...word,
    startMs: leadMs + (word.startMs - leadMs) / tempo,
    endMs: leadMs + (word.endMs - leadMs) / tempo,
  }));
}

const apiKey = process.env.ELEVENLABS_API_KEY;
const voiceId = process.env.ELEVENLABS_VOICE_ID;
if (!apiKey || !voiceId) {
  throw new Error(
    "Set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID outside the repository before generating the final voice."
  );
}

await ensureGeneratedDirectories();
const narration = await readNarration();
const modelId = process.env.ELEVENLABS_MODEL_ID ?? "eleven_multilingual_v2";
const leadMs = Number(process.env.MATCHPULSE_NARRATION_LEAD_MS ?? "500");
const speed = Number(process.env.MATCHPULSE_ELEVENLABS_SPEED ?? "1");
const url = new URL(
  `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`
);
url.searchParams.set("output_format", "mp3_44100_128");

const response = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "xi-api-key": apiKey,
  },
  body: JSON.stringify({
    text: narration,
    model_id: modelId,
    seed: 18237038,
    voice_settings: {
      stability: 0.65,
      similarity_boost: 0.78,
      style: 0,
      use_speaker_boost: true,
      speed,
    },
  }),
});

if (!response.ok) {
  throw new Error(
    `ElevenLabs request failed (${response.status}): ${await response.text()}`
  );
}

const result = (await response.json()) as ElevenLabsResponse;
const alignment = result.alignment ?? result.normalized_alignment;
if (!alignment)
  throw new Error("ElevenLabs response did not include alignment.");

const sourceAudioFile = path.join(
  generatedDir,
  "narration-elevenlabs-source.mp3"
);
const audioFile = path.join(generatedDir, "narration.mp3");
await writeFile(sourceAudioFile, Buffer.from(result.audio_base64, "base64"));
const sourceDuration = await mediaDurationSeconds(sourceAudioFile);
const targetDuration = 103.5;
const tempo =
  sourceDuration + leadMs / 1000 > 104.5 ? sourceDuration / targetDuration : 1;

if (tempo > 1.08) {
  throw new Error(
    `Narration is ${sourceDuration.toFixed(
      2
    )}s and requires excessive time compression (${tempo.toFixed(3)}x).`
  );
}

await execFileAsync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-i",
  sourceAudioFile,
  "-filter:a",
  `atempo=${tempo.toFixed(6)}`,
  "-ar",
  "48000",
  "-ac",
  "2",
  "-b:a",
  "192k",
  audioFile,
]);

const words = retimeWords(alignmentToWords(alignment, leadMs), leadMs, tempo);
const captions = wordsToCaptions(words);
const duration = await mediaDurationSeconds(audioFile);

if (duration + leadMs / 1000 > 104.5) {
  throw new Error(
    `Narration is ${duration.toFixed(
      2
    )}s and will not fit the 105s composition. Regenerate with a higher MATCHPULSE_ELEVENLABS_SPEED.`
  );
}

await writeJson(path.join(generatedDir, "captions.json"), captions);
await writeJson(path.join(generatedDir, "audio.json"), {
  source: "ElevenLabs timestamped TTS",
  modelId,
  voiceId,
  speed,
  tempo,
  sourceDurationSeconds: sourceDuration,
  durationSeconds: duration,
  file: "narration.mp3",
});

console.log(
  `Generated ${duration.toFixed(2)}s ElevenLabs narration with ${
    captions.length
  } caption cues (${tempo.toFixed(3)}x finishing tempo).`
);
