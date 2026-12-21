import type { ReactNode } from "react";
import { LoadMission } from "@/application/LoadMission";
import { MissionPlayer } from "@/application/MissionPlayer";
import type { PreferenceStore } from "@/application/ports/PreferenceStore";
import { RunSynchronizers } from "@/application/RunSynchronizers";
import { SignIn } from "@/application/SignIn";
import { FakeEngine } from "@/application/testing/FakeEngine";
import { FakeSessions } from "@/application/testing/FakeSessions";
import { FakeTimer } from "@/application/testing/FakeTimer";
import { ScriptedRunGateway } from "@/application/testing/ScriptedRunGateway";
import type { MissionDto } from "@/domain/generated";
import type { RunKey } from "@/domain/run";
import { ServicesContext, type AppServices } from "./services";

export const MISSION = {
  id: "initiation",
  title: "Premier contact",
  briefing: "Ton ordre de mission.",
  scope: ["10.10.0.10"],
} as MissionDto;

export class MemoryPreferences implements PreferenceStore {
  readonly entries = new Map<string, string>();

  read(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  write(key: string, value: string): void {
    this.entries.set(key, value);
  }

  remove(key: string): void {
    this.entries.delete(key);
  }
}

/** Services de l'application avec des ports simulés, que le test règle et inspecte. */
export class TestServices implements AppServices {
  readonly engine = new FakeEngine();
  readonly runs = new ScriptedRunGateway();
  readonly timer = new FakeTimer();
  readonly preferences = new MemoryPreferences();
  readonly sessions = new FakeSessions();
  readonly saves = new RunSynchronizers(this.runs, this.timer);
  catalogueError: Error | null = null;

  readonly signIn = new SignIn(this.sessions);
  readonly loadMission = new LoadMission(
    this.sessions,
    {
      list: async () => {
        if (this.catalogueError) throw this.catalogueError;
        const current = { id: "recrue", label: "Recrue", minXp: 0 };
        return { totalXp: 0, maxXp: 100, rank: { current, next: null, progress: 0 }, missions: [MISSION] };
      },
    },
    this.runs,
    this.saves,
  );

  createMissionPlayer(key: RunKey): MissionPlayer {
    return new MissionPlayer(this.engine, this.saves.of(key), { now: () => new Date() });
  }
}

export function withServices(services: AppServices, children: ReactNode) {
  return <ServicesContext value={services}>{children}</ServicesContext>;
}
