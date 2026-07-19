import { Composition } from "remotion";
import storyboard from "../script/storyboard.json";
import { MatchPulseDemo } from "./MatchPulseDemo";

export const RemotionRoot = () => {
  return (
    <Composition
      id="MatchPulseDemo"
      component={MatchPulseDemo}
      durationInFrames={storyboard.durationSeconds * storyboard.fps}
      fps={storyboard.fps}
      width={storyboard.width}
      height={storyboard.height}
    />
  );
};
