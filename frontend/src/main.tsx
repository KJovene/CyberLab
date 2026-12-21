/** Assemblage de l'application : le seul fichier qui choisit l'implémentation de chaque port. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter } from "react-router";
import { LoadMission } from "@/application/LoadMission";
import { MissionPlayer } from "@/application/MissionPlayer";
import { RunSynchronizer } from "@/application/RunSynchronizer";
import { SignIn } from "@/application/SignIn";
import { BrowserTimer } from "@/infrastructure/browser/BrowserTimer";
import { LocalPreferenceStore } from "@/infrastructure/browser/LocalPreferenceStore";
import { SystemClock } from "@/infrastructure/browser/SystemClock";
import { loadShippedModule, WasmGameEngine } from "@/infrastructure/engine/WasmGameEngine";
import { HttpClient } from "@/infrastructure/http/HttpClient";
import { HttpMissionGateway } from "@/infrastructure/http/HttpMissionGateway";
import { HttpRunGateway } from "@/infrastructure/http/HttpRunGateway";
import { HttpSessionGateway } from "@/infrastructure/http/HttpSessionGateway";
import { App, routes } from "@/presentation/App";
import type { AppServices } from "@/presentation/services";
import { applyStoredTheme } from "@/presentation/theme/applyTheme";
import "@/presentation/theme/globals.css";

const http = new HttpClient((input, init) => fetch(input, init));
const sessions = new HttpSessionGateway(http);
const runs = new HttpRunGateway(http);
const engine = new WasmGameEngine(loadShippedModule);
const timer = new BrowserTimer();
const clock = new SystemClock();
const preferences = new LocalPreferenceStore();

const services: AppServices = {
  sessions,
  signIn: new SignIn(sessions),
  loadMission: new LoadMission(new HttpMissionGateway(http), runs),
  preferences,
  createMissionPlayer: () => new MissionPlayer(engine, new RunSynchronizer(runs, timer), clock),
};

applyStoredTheme(preferences);

const root = document.getElementById("root");
if (!root) throw new Error("Élément #root absent de index.html.");
createRoot(root).render(
  <StrictMode>
    <App services={services} router={createBrowserRouter(routes)} />
  </StrictMode>,
);
