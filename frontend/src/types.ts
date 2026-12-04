export type ProviderName = 'gemini' | 'yandex' | 'cloudru' | 'ollama' | 'custom';

export type SettingsTab = 'appearance' | 'agents' | 'models';

export interface ProviderPreset {
  id: ProviderName;
  label: string;
  default_model: string;
  configured?: boolean;
  masked_key?: string;
  base_url?: string;
  project?: string | null;
  missing_hint?: string;
}

export interface ProviderStatus {
  provider: ProviderName;
  label: string;
  model: string;
  base_url: string;
  project: string | null;
  configured: boolean;
  masked_key: string;
  missing_hint: string;
  presets: ProviderPreset[];
}

export interface ProviderUpdatePayload {
  provider: ProviderName;
  model?: string | null;
  api_key?: string | null;
  base_url?: string | null;
  folder_id?: string | null;
}

export interface TreeFolderNode {
  type: 'folder';
  name: string;
  path: string;
  children: TreeNode[];
}

export interface TreeFileNode {
  type: 'file';
  name: string;
  path: string;
  title: string;
  tags: string[];
  is_context: boolean;
  author_model?: string | null;
  word_count: number;
  updated_at: number;
}

export type TreeNode = TreeFolderNode | TreeFileNode;

export interface NoteSummary {
  path: string;
  title: string;
  folder: string;
  tags: string[];
  outgoing_raw: string[];
  is_context: boolean;
  author_model?: string | null;
  word_count: number;
  updated_at: number;
}

export interface OutgoingLink {
  raw: string;
  resolved_path: string | null;
  title?: string | null;
}

export interface Backlink {
  path: string;
  title: string;
}

export interface NotebookContext {
  context_files: string[];
  pinned_skills: string[];
  rules_text: string;
}

export interface NoteDetail {
  path: string;
  title: string;
  content: string;
  body: string;
  frontmatter: Record<string, unknown>;
  tags: string[];
  author_model?: string | null;
  outgoing_links: OutgoingLink[];
  backlinks: Backlink[];
  notebook_context: NotebookContext;
  word_count: number;
  updated_at: number;
}

export interface GraphNode {
  id: string;
  label: string;
  folder: string;
  tags: string[];
  author_model?: string | null;
  word_count: number;
  degree: number;
  is_cluster?: boolean;
  cluster_count?: number;
  cluster_folder?: string;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: 'wikilink' | 'semantic';
  weight: number;
  bundle_count?: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface RagStats {
  notes_count: number;
  chunks_count: number;
  embedding_backend: string;
  embedding_signature: string;
}

export interface RagReindexResult extends RagStats {
  indexed: number;
  skipped: number;
  deleted: number;
}

export interface RagHit {
  id: number;
  note_path: string;
  title: string;
  chunk_index: number;
  heading: string;
  text: string;
  score: number;
  semantic_sim: number;
  in_scope: boolean;
  fts_match?: boolean;
  tags?: string[];
  tag_match?: boolean;
}

export interface SkillDef {
  id: string;
  name: string;
  icon: string;
  description: string;
  folders: string[];
  keywords: string[];
  instructions?: string;
  is_fallback: boolean;
}

export interface SkillUpsertPayload {
  id?: string;
  name: string;
  icon: string;
  description: string;
  folders: string[];
  keywords: string[];
  instructions: string;
}

export interface ActiveSkill {
  id: string;
  name: string;
  icon: string;
  description: string;
  reason: string;
  score: number;
  pinned: boolean;
}

export interface SpecializationState {
  active_skills: ActiveSkill[];
  notebook_rules: string;
  context_files: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
  active_notes: string[];
  notebook?: string;
  message_count?: number;
}

export interface ToolCallItem {
  call_id: string;
  name: string;
  arguments: string;
  output_preview: string;
  status: 'running' | 'done';
}

export interface TokenUsage {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached_tokens?: number;
  cleared_tool_outputs?: number;
  compacted_messages?: number;
}

export interface StoredChatMessage {
  id: number;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: {
    active_note?: string | null;
    scope_paths?: string[];
    tool_calls?: ToolCallItem[];
    citations?: string[];
    active_skills?: ActiveSkill[];
    provider?: string;
    model?: string;
    usage?: TokenUsage;
    error?: boolean;
  };
  created_at: number;
}

export interface ChatMessage {
  id: string | number;
  role: 'user' | 'assistant';
  content: string;
  tool_calls: ToolCallItem[];
  citations: string[];
  active_skills: ActiveSkill[];
  isStreaming?: boolean;
  compacting?: boolean;
  isError?: boolean;
  provider?: string;
  model?: string;
  usage?: TokenUsage;
  created_at?: number;
}

export type ChatStreamEvent =
  | {
      type: 'specialization';
      active_skills: ActiveSkill[];
      notebook_rules: string;
      context_files: string[];
    }
  | {
      type: 'compaction';
      status: 'running' | 'done' | 'skipped';
      compacted_messages: number;
      summary_chars?: number;
    }
  | {
      type: 'token';
      delta: string;
    }
  | {
      type: 'tool_call';
      call_id: string;
      name: string;
      arguments: string;
      output_preview: string;
      status: 'running' | 'done';
    }
  | {
      type: 'tool_output';
      call_id: string;
      name: string;
      output_preview: string;
      citations: string[];
    }
  | {
      type: 'vault_updated';
    }
  | {
      type: 'skills_updated';
    }
  | {
      type: 'done';
      message_id: number;
      full_text: string;
      tool_calls: ToolCallItem[];
      citations: string[];
      active_skills: ActiveSkill[];
      provider?: string;
      model?: string;
      usage?: TokenUsage;
    }
  | {
      type: 'error';
      message: string;
      message_id?: number;
    };

export type CenterMode = 'preview' | 'edit' | 'graph';
