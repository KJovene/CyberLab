import type { ReactNode } from "react";
import { LoadMission } from "@/application/LoadMission";
import { MissionPlayer } from "@/application/MissionPlayer";
import type { PreferenceStore } from "@/application/ports/PreferenceStore";
import { RunSynchronizer } from "@/application/RunSynchronizer";
import { SignIn } from "@/application/SignIn";
import { FakeEngine } from "@/application/testing/FakeEngine";
import { FakeTimer } from "@/application/testing/FakeTimer";
import { ScriptedRunGateway } from "@/application/testing/ScriptedRunGateway";
import type { MissionDto, UserDto } from "@/domain/generated";
import type { LoginResult } from "@/application/ports/SessionGateway";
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
  readonly logins: { email: string; password: string }[] = [];
  user: UserDto | null = null;
  loginResult: LoginResult | Promise<LoginResult> = { kind: "refused" };
  catalogueError: Error | null = null;

  readonly sessions = {
    current: async () => this.user,
    login: async (email: string, password: string) => {
      this.logins.push({ email, password });
      return this.loginResult;
    },
    logout: async () => {},
  };
  readonly signIn = new SignIn(this.sessions);
  readonly loadMission = new LoadMission(
    {
      list: async () => {
        if (this.catalogueError) throw this.catalogueError;
        const current = { id: "recrue", label: "Recrue", minXp: 0 };
        return { totalXp: 0, maxXp: 100, rank: { current, next: null, progress: 0 }, missions: [MISSION] };
      },
    },
    this.runs,
  );

  createMissionPlayer(): MissionPlayer {
    return new MissionPlayer(this.engine, new RunSynchronizer(this.runs, this.timer), { now: () => new Date() });
  }
}

export function withServices(services: AppServices, children: ReactNode) {
  return <ServicesContext value={services}>{children}</ServicesContext>;
}
