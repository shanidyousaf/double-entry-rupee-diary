import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // PERMANENT once published on Google Play (chosen by the owner: com.zbook.app).
  appId: "com.zbook.app",
  appName: "Zbook",
  webDir: "dist/android",
  android: {
    allowMixedContent: false,
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
