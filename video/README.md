# MatchPulse demo video

This directory contains the reproducible, agent-driven production pipeline for
the 105-second MatchPulse hackathon demo.

## Pipeline

```bash
pnpm --dir app build
pnpm --dir video capture
pnpm --dir video voice:local       # timing/preview voice, no API key
pnpm --dir video studio
pnpm --dir video render
pnpm --dir video qa
```

For the final narration, configure credentials outside the repository and run:

```bash
export ELEVENLABS_API_KEY=...
export ELEVENLABS_VOICE_ID=...
pnpm --dir video finalize:elevenlabs
```

The ElevenLabs generator uses the timestamped speech endpoint so the same call
produces both narration and synchronized caption timing. The finalize command
then renders, masters, and verifies the submission MP4 in one pass.

## Generated files

Raw capture, narration, caption timing, and rendered MP4 files are deliberately
ignored by Git. The committed files are the narration, storyboard, capture
automation, and deterministic Remotion composition.

The capture is honest by design: it records the real captured TxLINE replay,
local Solana escrow transactions, proof settlement, and payout. It never labels
the replay as a live match, and it never describes the displayed probabilities
as payout pricing.
