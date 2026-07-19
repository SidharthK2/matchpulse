import { Audio, Video } from "@remotion/media";
import React from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import audioMeta from "../public/generated/audio.json";
import captions from "../public/generated/captions.json";
import markerData from "../public/generated/markers.json";

const colors = {
  background: "#070909",
  panel: "#111515",
  border: "#263030",
  text: "#f7faf9",
  muted: "#9aa7a4",
  green: "#43d99a",
  cyan: "#3db7ff",
  amber: "#ffbd4a",
};

const fps = 30;
const sec = (seconds: number) => Math.round(seconds * fps);

const fade = (frame: number, duration = 16) =>
  interpolate(frame, [0, duration], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

const Brand = ({ compact = false }: { compact?: boolean }) => (
  <div
    style={{ display: "flex", alignItems: "baseline", gap: compact ? 18 : 28 }}
  >
    <strong
      style={{
        color: colors.text,
        fontSize: compact ? 38 : 72,
        letterSpacing: -2.5,
      }}
    >
      MatchPulse
    </strong>
    <span
      style={{
        color: colors.muted,
        fontSize: compact ? 20 : 30,
        fontWeight: 520,
      }}
    >
      The right market, at the right moment.
    </span>
  </div>
);

const ProblemScene = () => {
  const frame = useCurrentFrame();
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 90 } });
  const moments = [
    { label: "KICK-OFF", at: 0.12, color: colors.cyan },
    { label: "GOAL", at: 0.32, color: colors.green },
    { label: "VAR", at: 0.46, color: colors.amber },
    { label: "HALFTIME", at: 0.62, color: colors.cyan },
    { label: "RED CARD", at: 0.76, color: "#fb7185" },
    { label: "FULL TIME", at: 0.92, color: colors.green },
  ];

  return (
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(circle at 22% 20%, rgba(61,183,255,.15), transparent 34%), #070909",
        padding: "74px 96px",
        fontFamily: "Geist Variable, sans-serif",
      }}
    >
      <Brand compact />
      <div
        style={{
          marginTop: 120,
          maxWidth: 1320,
          opacity: enter,
          transform: `translateY(${interpolate(enter, [0, 1], [38, 0])}px)`,
        }}
      >
        <div
          style={{
            color: colors.text,
            fontSize: 84,
            fontWeight: 750,
            letterSpacing: -4.6,
            lineHeight: 1.02,
          }}
        >
          Live matches create thousands of marketable moments.
        </div>
        <div
          style={{
            marginTop: 30,
            color: colors.muted,
            fontSize: 38,
            fontWeight: 530,
          }}
        >
          Manual market operations cannot keep pace with the game.
        </div>
      </div>

      <div style={{ position: "absolute", left: 110, right: 110, bottom: 210 }}>
        <div
          style={{
            height: 3,
            background: "linear-gradient(90deg, #243131, #4a6662, #243131)",
          }}
        />
        {moments.map((moment, index) => {
          const arrival = spring({
            frame: frame - 74 - index * 13,
            fps,
            config: { damping: 15, stiffness: 120 },
          });
          return (
            <div
              key={moment.label}
              style={{
                position: "absolute",
                left: `${moment.at * 100}%`,
                top: -11,
                opacity: arrival,
                transform: `translate(-50%, ${interpolate(
                  arrival,
                  [0, 1],
                  [28, 0]
                )}px)`,
              }}
            >
              <div
                style={{
                  width: 23,
                  height: 23,
                  borderRadius: 999,
                  background: moment.color,
                  boxShadow: `0 0 30px ${moment.color}`,
                }}
              />
              <div
                style={{
                  marginTop: 18,
                  marginLeft: 11,
                  color: moment.color,
                  fontSize: 18,
                  fontWeight: 750,
                  letterSpacing: 1.4,
                  whiteSpace: "nowrap",
                  transform: "translateX(-50%)",
                }}
              >
                {moment.label}
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

const ProductScene = () => {
  const frame = useCurrentFrame();
  const steps = [
    "TxLINE data",
    "Audited template",
    "Solana market",
    "Proof",
    "Payout",
  ];

  return (
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(circle at 70% 30%, rgba(67,217,154,.14), transparent 36%), #070909",
        padding: "72px 96px",
        fontFamily: "Geist Variable, sans-serif",
      }}
    >
      <Brand compact />
      <div
        style={{
          marginTop: 120,
          color: colors.text,
          fontSize: 75,
          fontWeight: 750,
          letterSpacing: -3.5,
        }}
      >
        Autonomous markets. Deterministic settlement.
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 115,
        }}
      >
        {steps.map((step, index) => {
          const progress = spring({
            frame: frame - 20 - index * 22,
            fps,
            config: { damping: 17, stiffness: 105 },
          });
          return (
            <React.Fragment key={step}>
              <div
                style={{
                  width: index === 1 ? 270 : 224,
                  height: 142,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "0 24px",
                  borderRadius: 22,
                  border: `2px solid ${
                    index === 3 ? colors.green : colors.border
                  }`,
                  background:
                    index === 3 ? "rgba(67,217,154,.11)" : colors.panel,
                  color: index === 3 ? colors.green : colors.text,
                  fontSize: 28,
                  fontWeight: 670,
                  textAlign: "center",
                  opacity: progress,
                  transform: `scale(${interpolate(
                    progress,
                    [0, 1],
                    [0.82, 1]
                  )})`,
                }}
              >
                {step}
              </div>
              {index < steps.length - 1 && (
                <div
                  style={{
                    color: colors.muted,
                    fontSize: 37,
                    opacity: progress,
                  }}
                >
                  →
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
      <div
        style={{
          marginTop: 78,
          display: "flex",
          gap: 20,
          color: colors.muted,
          fontSize: 28,
        }}
      >
        {[
          "No manual market operator",
          "No admin-selected result",
          "Every transition visible",
        ].map((item) => (
          <div
            key={item}
            style={{
              padding: "15px 23px",
              border: `1px solid ${colors.border}`,
              borderRadius: 999,
            }}
          >
            {item}
          </div>
        ))}
      </div>
    </AbsoluteFill>
  );
};

const Callout = ({ text }: { text: string }) => {
  const frame = useCurrentFrame();
  const opacity = fade(frame, 10);
  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        top: 187,
        transform: `translateX(-50%) translateY(${interpolate(
          opacity,
          [0, 1],
          [-10, 0]
        )}px)`,
        padding: "13px 24px",
        borderRadius: 999,
        border: "1px solid rgba(61,183,255,.65)",
        background: "rgba(6,12,14,.88)",
        color: colors.cyan,
        fontSize: 21,
        fontWeight: 760,
        letterSpacing: 1.2,
        opacity,
        boxShadow: "0 12px 40px rgba(0,0,0,.35)",
      }}
    >
      {text}
    </div>
  );
};

const ClickPulse = ({ x, y }: { x: number; y: number }) => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, 18], [0, 1], {
    easing: Easing.out(Easing.cubic),
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <div
      style={{
        position: "absolute",
        left: x,
        top: y,
        width: interpolate(progress, [0, 1], [20, 86]),
        height: interpolate(progress, [0, 1], [20, 86]),
        borderRadius: 999,
        border: `4px solid ${colors.cyan}`,
        transform: "translate(-50%, -50%)",
        opacity: interpolate(progress, [0, 0.25, 1], [0, 1, 0]),
        boxShadow: `0 0 25px ${colors.cyan}`,
      }}
    />
  );
};

const DemoScene = () => {
  const frame = useCurrentFrame();
  const entrance = interpolate(frame, [0, 12], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const replayStartedAt =
    markerData.markers.find((marker) => marker.name === "replay_started")
      ?.atMs ?? 2676;
  const trimBefore = Math.round((replayStartedAt / 1000) * fps);

  return (
    <AbsoluteFill style={{ background: colors.background }}>
      <Video
        src={staticFile("generated/demo.webm")}
        trimBefore={trimBefore}
        muted
        objectFit="cover"
        style={{
          width: "100%",
          height: "100%",
          opacity: entrance,
          transform: `scale(${interpolate(entrance, [0, 1], [1.025, 1])})`,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          boxShadow: "inset 0 0 80px rgba(0,0,0,.34)",
          pointerEvents: "none",
        }}
      />
    </AbsoluteFill>
  );
};

const VisionScene = () => {
  const frame = useCurrentFrame();
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 85 } });
  const templateNames = [
    "TOTAL GOALS",
    "NEXT GOAL",
    "CARDS",
    "CORNERS",
    "MATCH STATE",
  ];

  return (
    <AbsoluteFill
      style={{
        background:
          "radial-gradient(circle at 50% 35%, rgba(61,183,255,.14), transparent 42%), #070909",
        padding: "72px 96px",
        fontFamily: "Geist Variable, sans-serif",
      }}
    >
      <Brand compact />
      <div
        style={{
          marginTop: 82,
          textAlign: "center",
          opacity: enter,
          transform: `translateY(${interpolate(enter, [0, 1], [30, 0])}px)`,
        }}
      >
        <div
          style={{
            color: colors.text,
            fontSize: 72,
            fontWeight: 760,
            letterSpacing: -3.5,
          }}
        >
          One template today. A market engine that scales.
        </div>
        <div
          style={{
            marginTop: 20,
            color: colors.muted,
            fontSize: 31,
          }}
        >
          Each template will define its trigger, timing, odds input, and proof
          predicate before it can launch a market.
        </div>
      </div>

      <div
        style={{
          marginTop: 92,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 18,
        }}
      >
        {templateNames.map((name, index) => {
          const item = spring({
            frame: frame - 28 - index * 10,
            fps,
            config: { damping: 15, stiffness: 105 },
          });
          const shipped = index === 0;
          return (
            <div
              key={name}
              style={{
                minWidth: index === 4 ? 235 : 190,
                padding: "24px 28px",
                borderRadius: 17,
                border: `1px solid ${shipped ? colors.green : colors.border}`,
                background: shipped ? "rgba(67,217,154,.12)" : colors.panel,
                color: shipped ? colors.green : colors.muted,
                textAlign: "center",
                fontSize: 21,
                fontWeight: 730,
                letterSpacing: 0.7,
                opacity: item,
                transform: `translateY(${interpolate(
                  item,
                  [0, 1],
                  [22, 0]
                )}px)`,
              }}
            >
              {name}
              <div
                style={{
                  marginTop: 7,
                  fontSize: 14,
                  letterSpacing: 1.1,
                  opacity: 0.75,
                }}
              >
                {shipped ? "SHIPPED" : "FUTURE TEMPLATE"}
              </div>
            </div>
          );
        })}
      </div>

      <div
        style={{
          position: "absolute",
          left: 96,
          right: 96,
          bottom: 150,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 32,
          color: colors.text,
          fontSize: 31,
          fontWeight: 650,
        }}
      >
        <span style={{ color: colors.cyan }}>Live TxLINE data</span>
        <span style={{ color: colors.muted }}>→</span>
        <span>Dynamic selection</span>
        <span style={{ color: colors.muted }}>→</span>
        <span style={{ color: colors.green }}>Proof-settled markets</span>
      </div>
    </AbsoluteFill>
  );
};

const Captions = () => {
  const frame = useCurrentFrame();
  const { fps: compositionFps } = useVideoConfig();
  const nowMs = (frame / compositionFps) * 1000;
  const cue = captions.find(
    (caption) => nowMs >= caption.startMs && nowMs < caption.endMs
  );
  if (!cue) return null;

  const cueStartFrame = (cue.startMs / 1000) * compositionFps;
  const opacity = interpolate(frame - cueStartFrame, [0, 5], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        position: "absolute",
        left: "50%",
        bottom: 34,
        transform: "translateX(-50%)",
        width: "fit-content",
        maxWidth: 1460,
        padding: "14px 25px 16px",
        borderRadius: 14,
        background: "rgba(2,5,6,.86)",
        border: "1px solid rgba(255,255,255,.12)",
        color: "white",
        fontFamily: "Geist Variable, sans-serif",
        fontSize: 38,
        fontWeight: 650,
        lineHeight: 1.16,
        textAlign: "center",
        opacity,
        boxShadow: "0 12px 45px rgba(0,0,0,.45)",
      }}
    >
      {cue.text}
    </div>
  );
};

export const MatchPulseDemo = () => {
  const audioFile = audioMeta.file;
  return (
    <AbsoluteFill
      style={{
        background: colors.background,
        fontFamily: "Geist Variable, sans-serif",
      }}
    >
      <Sequence from={0} durationInFrames={sec(12)}>
        <ProblemScene />
      </Sequence>
      <Sequence from={sec(12)} durationInFrames={sec(11)}>
        <ProductScene />
      </Sequence>
      <Sequence from={sec(23)} durationInFrames={sec(63)}>
        <DemoScene />
      </Sequence>

      <Sequence from={sec(23)} durationInFrames={sec(19)}>
        <Callout text="REAL CAPTURED TxLINE REPLAY" />
      </Sequence>
      <Sequence from={sec(42)} durationInFrames={sec(8)}>
        <Callout text="HALFTIME TRIGGER → MARKET CREATED" />
      </Sequence>
      <Sequence from={sec(50)} durationInFrames={sec(6)}>
        <Callout text="0.2 SOL ESCROWED ON-CHAIN" />
      </Sequence>
      <Sequence from={sec(56)} durationInFrames={sec(11)}>
        <Callout text="MARKET LOCKED AT SECOND-HALF KICKOFF" />
      </Sequence>
      <Sequence from={sec(67)} durationInFrames={sec(10)}>
        <Callout text="TxLINE PROOF → DETERMINISTIC RESULT" />
      </Sequence>
      <Sequence from={sec(77)} durationInFrames={sec(4.1)}>
        <Callout text="NO WINS · CLAIM UNLOCKED" />
      </Sequence>
      <Sequence from={sec(81.1)} durationInFrames={sec(4.9)}>
        <Callout text="PLAYER B PAID 0.2 SOL FROM ESCROW" />
      </Sequence>

      <Sequence from={sec(47.6)} durationInFrames={sec(0.8)}>
        <ClickPulse x={895} y={805} />
      </Sequence>
      <Sequence from={sec(49.6)} durationInFrames={sec(0.8)}>
        <ClickPulse x={1625} y={805} />
      </Sequence>
      <Sequence from={sec(81.1)} durationInFrames={sec(0.8)}>
        <ClickPulse x={1520} y={810} />
      </Sequence>

      <Sequence from={sec(86)} durationInFrames={sec(19)}>
        <VisionScene />
      </Sequence>

      <Sequence from={sec(0.5)}>
        <Audio src={staticFile(`generated/${audioFile}`)} volume={1} />
      </Sequence>
      <Captions />
    </AbsoluteFill>
  );
};
