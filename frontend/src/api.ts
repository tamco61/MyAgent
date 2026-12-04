import type {
  ChatSession,
  ChatStreamEvent,
  GraphData,
  NoteDetail,
  NoteSummary,
  ProviderName,
  ProviderStatus,
  ProviderUpdatePayload,
  RagHit,
  RagReindexResult,
  RagStats,
  SkillDef,
  SkillUpsertPayload,
  SpecializationState,
  StoredChatMessage,
  TreeNode,
} from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) detail = txt;
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function getProvider(): Promise<ProviderStatus> {
  return requestJson<ProviderStatus>('/api/provider');
}

export async function updateProvider(payload: ProviderUpdatePayload): Promise<ProviderStatus> {
  return requestJson<ProviderStatus>('/api/provider', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listProviderModels(
  payload: ProviderUpdatePayload
): Promise<{ provider: ProviderName; models: string[] }> {
  return requestJson<{ provider: ProviderName; models: string[] }>('/api/provider/models', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getVaultTree(): Promise<{ tree: TreeNode[]; notes: NoteSummary[] }> {
  return requestJson<{ tree: TreeNode[]; notes: NoteSummary[] }>('/api/vault/tree');
}

export async function readNote(path: string): Promise<NoteDetail> {
  const params = new URLSearchParams({ path });
  return requestJson<NoteDetail>(`/api/vault/note?${params.toString()}`);
}

export async function writeNote(path: string, content: string): Promise<NoteDetail> {
  return requestJson<NoteDetail>('/api/vault/note', {
    method: 'POST',
    body: JSON.stringify({ path, content }),
  });
}

export async function appendNote(payload: {
  path: string;
  content: string;
  heading?: string | null;
  tags?: string[] | null;
  author_model?: string | null;
}): Promise<NoteDetail> {
  return requestJson<NoteDetail>('/api/vault/note/append', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteNote(path: string): Promise<{ deleted: boolean; path: string }> {
  const params = new URLSearchParams({ path });
  return requestJson<{ deleted: boolean; path: string }>(`/api/vault/note?${params.toString()}`, {
    method: 'DELETE',
  });
}

export async function createNotebook(
  path: string,
  instructions = ''
): Promise<{ path: string; name: string; created: boolean; has_context: boolean }> {
  return requestJson<{ path: string; name: string; created: boolean; has_context: boolean }>(
    '/api/vault/notebook',
    {
      method: 'POST',
      body: JSON.stringify({ path, instructions }),
    }
  );
}

export async function deleteNotebook(
  path: string
): Promise<{ deleted: boolean; original_path: string; trash_path: string; notes_count: number }> {
  const params = new URLSearchParams({ path });
  return requestJson<{ deleted: boolean; original_path: string; trash_path: string; notes_count: number }>(
    `/api/vault/notebook?${params.toString()}`,
    {
      method: 'DELETE',
    }
  );
}

export async function importChatNote(payload: {
  title: string;
  raw_text: string;
  folder: string;
  tags?: string[] | null;
}): Promise<NoteDetail> {
  return requestJson<NoteDetail>('/api/vault/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getGraph(includeSemantic = true): Promise<GraphData> {
  const params = new URLSearchParams({ include_semantic: String(includeSemantic) });
  return requestJson<GraphData>(`/api/graph?${params.toString()}`);
}

export async function getRagStats(): Promise<RagStats> {
  return requestJson<RagStats>('/api/rag/stats');
}

export async function reindexRag(force = false): Promise<RagReindexResult> {
  const params = new URLSearchParams({ force: String(force) });
  return requestJson<RagReindexResult>(`/api/rag/reindex?${params.toString()}`, {
    method: 'POST',
  });
}

export async function searchRag(params: {
  q: string;
  top_k?: number;
  scope?: string[];
  scope_only?: boolean;
}): Promise<{ query: string; hits: RagHit[] }> {
  const qs = new URLSearchParams();
  qs.set('q', params.q);
  if (params.top_k !== undefined) qs.set('top_k', String(params.top_k));
  if (params.scope_only !== undefined) qs.set('scope_only', String(params.scope_only));
  for (const s of params.scope ?? []) {
    if (s) qs.append('scope', s);
  }
  return requestJson<{ query: string; hits: RagHit[] }>(`/api/rag/search?${qs.toString()}`);
}

export async function listSkills(): Promise<{ skills: SkillDef[] }> {
  return requestJson<{ skills: SkillDef[] }>('/api/skills');
}

export async function createSkill(payload: SkillUpsertPayload): Promise<SkillDef> {
  return requestJson<SkillDef>('/api/skills', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateSkill(skillId: string, payload: SkillUpsertPayload): Promise<SkillDef> {
  return requestJson<SkillDef>(`/api/skills/${encodeURIComponent(skillId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteSkill(skillId: string): Promise<{ deleted: boolean; id: string }> {
  return requestJson<{ deleted: boolean; id: string }>(
    `/api/skills/${encodeURIComponent(skillId)}`,
    { method: 'DELETE' }
  );
}

export async function previewSpecialization(
  payload: {
    query?: string;
    active_note?: string | null;
    scope_paths: string[];
    pinned_skills: string[];
    notebook?: string | null;
  },
  signal?: AbortSignal
): Promise<SpecializationState> {
  return requestJson<SpecializationState>('/api/skills/preview', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      query: payload.query ?? '',
      active_note: payload.active_note ?? null,
      scope_paths: payload.scope_paths,
      pinned_skills: payload.pinned_skills,
      notebook: payload.notebook ?? null,
    }),
  });
}

export async function listSessions(notebook?: string): Promise<{ sessions: ChatSession[] }> {
  const qs = new URLSearchParams();
  if (notebook !== undefined) qs.set('notebook', notebook);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson<{ sessions: ChatSession[] }>(`/api/sessions${suffix}`);
}

export async function createSession(
  title = 'Новый диалог',
  activeNotes: string[] = [],
  notebook = ''
): Promise<ChatSession> {
  return requestJson<ChatSession>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({ title, active_notes: activeNotes, notebook }),
  });
}

export async function updateSession(
  sessionId: string,
  payload: { title?: string; notebook?: string }
): Promise<ChatSession> {
  return requestJson<ChatSession>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function getSessionMessages(
  sessionId: string
): Promise<{ session_id: string; messages: StoredChatMessage[] }> {
  return requestJson<{ session_id: string; messages: StoredChatMessage[] }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`
  );
}

export async function deleteSession(sessionId: string): Promise<{ deleted: boolean; session_id: string }> {
  return requestJson<{ deleted: boolean; session_id: string }>(
    `/api/sessions/${encodeURIComponent(sessionId)}`,
    { method: 'DELETE' }
  );
}

export async function streamChatTurn(
  payload: {
    session_id: string;
    message: string;
    active_note: string | null;
    scope_paths: string[];
    scope_only: boolean;
    pinned_skills: string[];
    enable_web: boolean;
  },
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) detail = txt;
    }
    throw new Error(detail);
  }

  if (!res.body) {
    throw new Error('Empty response stream');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n').trim();
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw) as ChatStreamEvent;
      onEvent(parsed);
    } catch {
      // Ignore malformed chunk
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepMatch: RegExpExecArray | null;
    while ((sepMatch = /\r?\n\r?\n/.exec(buffer)) !== null) {
      const block = buffer.slice(0, sepMatch.index);
      buffer = buffer.slice(sepMatch.index + sepMatch[0].length);
      if (block.trim()) {
        processBlock(block);
      }
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const block of buffer.split(/\r?\n\r?\n/)) {
      if (block.trim()) processBlock(block);
    }
  }
}
