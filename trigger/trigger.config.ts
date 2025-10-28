export default {
  project: process.env.TRIGGER_PROJECT_ID ?? "proj_jxckfimhcrgdiopzwyjq",
  maxDuration: 15 * 60 * 1000,
  dirs: ["apps/backend/src/trigger"]
} as const;
