import { Config } from "@remotion/cli/config";

Config.setBrowserExecutable(
  process.env.MATCHPULSE_CHROME_PATH ??
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
);
Config.setOverwriteOutput(true);
Config.setPixelFormat("yuv420p");
