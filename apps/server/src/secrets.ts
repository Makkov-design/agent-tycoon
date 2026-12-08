import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiKeySource } from '@agent-tycoon/shared';

/** What the secrets file holds. */
interface Saved {
  apiKey?: string;
  serverToken?: string;
}

/**
 * What the server keeps outside the world: the Anthropic API key pasted in the settings
 * (decision 25) and the server's own access token when it was started by hand (milestone 20).
 * They live in their own file in the data folder, readable by this user only, and never reach
 * the world, its saves, its exports or the clients. ANTHROPIC_API_KEY in the environment wins
 * over the saved key.
 */
export class FileSecrets {
  /** Where the secrets are kept; agents may not open it (`privateFiles`). */
  readonly file: string;
  private saved: Saved;

  constructor(
    dir: string,
    private env: NodeJS.ProcessEnv = process.env,
  ) {
    this.file = join(dir, 'secrets.json');
    this.saved = this.read();
  }

  /** The key agents sign in with by key: the environment's, else the saved one. */
  apiKey(): string | null {
    return this.env.ANTHROPIC_API_KEY?.trim() || this.saved.apiKey || null;
  }

  apiKeySource(): ApiKeySource {
    if (this.env.ANTHROPIC_API_KEY?.trim()) return 'env';
    return this.saved.apiKey ? 'saved' : null;
  }

  /** Keeps the key (null forgets it), replacing the file in one step. */
  setApiKey(key: string | null): void {
    const next: Saved = { ...this.saved };
    if (key) next.apiKey = key;
    else delete next.apiKey;
    this.write(next);
  }

  /**
   * The access token of a server started by hand (`pnpm start`, `pnpm dev`): made once and kept,
   * so a browser signed in stays signed in when the server restarts. The desktop app gives a
   * fresh one on every start instead (`AGENT_TYCOON_TOKEN`).
   */
  serverToken(): string {
    if (this.saved.serverToken) return this.saved.serverToken;
    const token = randomBytes(24).toString('base64url');
    this.write({ ...this.saved, serverToken: token });
    return token;
  }

  /** Replaces the file in one step. */
  private write(data: Saved): void {
    mkdirSync(join(this.file, '..'), { recursive: true });
    const next = `${this.file}.tmp`;
    // A file left behind may be readable by others: the secrets go only into a new one.
    rmSync(next, { force: true });
    writeFileSync(next, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    // Windows ignores the mode: there the user's own profile folder keeps the file private.
    chmodSync(next, 0o600);
    renameSync(next, this.file);
    this.saved = data;
  }

  private read(): Saved {
    if (!existsSync(this.file)) return {};
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>;
      const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
      const apiKey = text(data.apiKey);
      const serverToken = text(data.serverToken);
      return { ...(apiKey ? { apiKey } : {}), ...(serverToken ? { serverToken } : {}) };
    } catch {
      return {};
    }
  }
}
