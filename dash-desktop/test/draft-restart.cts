import {runElectronProfile} from "./electron-profile-runner.cjs";

// Both Electron main processes access the same local SQLite profile.
const agents=process.argv.includes("--agent-journeys");
const prefix=agents?"--agent-journeys-":"--workbench-restart-";
runElectronProfile("workflow",[[prefix+"write"],[prefix+"read"]],{
  supplied:agents?process.env.DASH_AGENT_JOURNEY_PROFILE:undefined,
  profileVariable:agents?"DASH_AGENT_JOURNEY_PROFILE":"DASH_DRAFT_SMOKE_PROFILE",
  timeout:agents?150000:90000,
  retainOnFailure:agents,
});
