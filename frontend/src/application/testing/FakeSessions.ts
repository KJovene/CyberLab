import type { UserDto } from "@/domain/generated";
import type { LoginResult, SessionGateway } from "../ports/SessionGateway";

export const ALICE: UserDto = { id: "1", username: "Alice", email: "alice@example.test" };
export const ZOE: UserDto = { id: "2", username: "Zoe", email: "zoe@example.test" };

/** Session réglée par le test. */
export class FakeSessions implements SessionGateway {
  user: UserDto | null = ALICE;
  currentError: Error | null = null;
  loginResult: LoginResult | Promise<LoginResult> = { kind: "refused" };
  readonly logins: { email: string; password: string }[] = [];

  async current(): Promise<UserDto | null> {
    if (this.currentError) throw this.currentError;
    return this.user;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    this.logins.push({ email, password });
    const result = await this.loginResult;
    if (result.kind === "signedIn") this.user = result.user;
    return result;
  }

  async logout(): Promise<void> {
    this.user = null;
  }
}
