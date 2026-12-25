import type { AntigravityConversationSummary } from '../../shared/types.js';

export interface AntigravityAdapterEnv {
  lsAddress?: string;
  csrfToken?: string;
}

function readEnv(override?: AntigravityAdapterEnv): { lsAddress: string; csrfToken: string } | null {
  const lsAddress = (override?.lsAddress ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? '').trim();
  const csrfToken = (override?.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? '').trim();
  if (!lsAddress || !csrfToken) return null;
  return { lsAddress, csrfToken };
}

function isLoopbackAddress(address: string): boolean {
  const cleaned = address.replace(/^https?:\/\//i, '');
  const host = cleaned.startsWith('[')
    ? cleaned.slice(0, cleaned.indexOf(']') + 1)
    : cleaned.split(':')[0] ?? '';
  const lower = host.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

export function isAntigravityConversationAdapterAvailable(
  envOverride?: AntigravityAdapterEnv,
): boolean {
  const env = readEnv(envOverride);
  return env !== null && isLoopbackAddress(env.lsAddress);
}

export interface ListConversationsResult {
  available: boolean;
  conversations: AntigravityConversationSummary[];
  error?: string;
}

/**
 * Optional read-only adapter for Antigravity's local ConversationService.
 * Strictly inert when ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN are absent,
 * and strictly restricted to loopback addresses.
 */
export async function listAntigravityConversations(options?: {
  pageSize?: number;
  env?: AntigravityAdapterEnv;
  fetchFn?: typeof fetch;
}): Promise<ListConversationsResult> {
  const env = readEnv(options?.env);
  if (!env) {
    return { available: false, conversations: [] };
  }
  if (!isLoopbackAddress(env.lsAddress)) {
    return {
      available: false,
      conversations: [],
      error: 'Refused non-loopback ANTIGRAVITY_LS_ADDRESS',
    };
  }

  const pageSize = Math.min(Math.max(options?.pageSize ?? 20, 1), 100);
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const baseUrl = env.lsAddress.startsWith('http')
    ? env.lsAddress.replace(/\/+$/, '')
    : `http://${env.lsAddress.replace(/\/+$/, '')}`;

  try {
    const response = await fetchFn(
      `${baseUrl}/product.v1.ConversationService/ListConversations`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-codeium-csrf-token': env.csrfToken,
        },
        body: JSON.stringify({ pageSize }),
        signal: AbortSignal.timeout(3000),
      },
    );

    if (!response.ok) {
      return {
        available: true,
        conversations: [],
        error: `Local ConversationService returned HTTP ${response.status}`,
      };
    }

    const data = (await response.json()) as {
      conversations?: Array<{
        id?: string;
        conversationId?: string;
        cascadeId?: string;
        title?: string;
        summary?: string;
        updatedAt?: string;
        lastModifiedTime?: string;
      }>;
    };

    const rawList = Array.isArray(data.conversations) ? data.conversations : [];
    const conversations: AntigravityConversationSummary[] = [];
    for (const item of rawList) {
      const id = item.conversationId ?? item.id ?? item.cascadeId;
      if (!id) continue;
      conversations.push({
        conversationId: id,
        title: (item.title ?? item.summary ?? id).trim() || id,
        updatedAt: item.updatedAt ?? item.lastModifiedTime,
      });
    }

    return { available: true, conversations };
  } catch (err) {
    return {
      available: true,
      conversations: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
