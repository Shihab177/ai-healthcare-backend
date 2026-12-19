import { logger } from '../../common/logger/logger.js';
import { env } from '../../config/env.js';

export interface PushMessage {
  token: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
}

export type PushResult = { ok: true } | { ok: false; error: string; permanent: boolean; deviceGone: boolean };

export interface PushProvider {
  readonly name: string;
  /** Results are in the same order as the messages. Throws only if the whole request failed. */
  send(messages: PushMessage[]): Promise<PushResult[]>;
}

/** Tokens issued by expo-notifications: ExponentPushToken[...] or ExpoPushToken[...]. */
export const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_BATCH = 100;

interface ExpoTicket {
  status: 'ok' | 'error';
  message?: string;
  details?: { error?: string };
}

export class ExpoPushProvider implements PushProvider {
  readonly name = 'expo';

  constructor(
    private readonly accessToken?: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(messages: PushMessage[]): Promise<PushResult[]> {
    if (messages.length > EXPO_BATCH) throw new Error(`Expo accepts at most ${EXPO_BATCH} messages per request`);
    const res = await this.fetchImpl(EXPO_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
      },
      body: JSON.stringify(
        messages.map((m) => ({ to: m.token, title: m.title, body: m.body, data: m.data, sound: 'default', priority: 'high' })),
      ),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Expo push request failed with HTTP ${res.status}`);

    const payload = (await res.json()) as { data?: ExpoTicket[] };
    const tickets = payload.data ?? [];
    return messages.map((_, i): PushResult => {
      const t = tickets[i];
      if (t?.status === 'ok') return { ok: true };
      const code = t?.details?.error ?? 'UnknownError';
      return {
        ok: false,
        error: `${code}${t?.message ? `: ${t.message}` : ''}`.slice(0, 255),
        deviceGone: code === 'DeviceNotRegistered',
        // Retrying cannot fix these.
        permanent: ['DeviceNotRegistered', 'InvalidCredentials', 'MessageTooBig'].includes(code),
      };
    });
  }
}

/** Development: prints what would be sent. Never prints the token. */
class LogPushProvider implements PushProvider {
  readonly name = 'log';
  async send(messages: PushMessage[]): Promise<PushResult[]> {
    for (const m of messages) logger.info({ push: { title: m.title, data: m.data } }, 'DEV ONLY: push notification');
    return messages.map(() => ({ ok: true }));
  }
}

let provider: PushProvider | null | undefined;

/** null when push is turned off. */
export function getPushProvider(): PushProvider | null {
  if (provider !== undefined) return provider;
  provider =
    env.PUSH_PROVIDER === 'expo'
      ? new ExpoPushProvider(env.EXPO_ACCESS_TOKEN)
      : env.PUSH_PROVIDER === 'log'
        ? new LogPushProvider()
        : null;
  return provider;
}
