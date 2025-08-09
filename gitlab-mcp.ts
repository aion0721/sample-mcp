import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "demo", version: "0.1.0" });

server.registerTool(
  "ping",
  {
    title: "Ping",
    description: "Returns pong",
    inputSchema: { text: z.string().optional() },
  },
  async ({ text }) => ({
    content: [{ type: "text", text: `pong ${text ?? ""}`.trim() }],
  })
);

await server.connect(new StdioServerTransport());

// すでにある import に続けてOK（z は使い回し）
const GITLAB_BASE_URL = process.env.GITLAB_BASE_URL!; // 例: https://gitlab.com/api/v4
const GITLAB_TOKEN = process.env.GITLAB_TOKEN!; // PAT (scope: api)

// 安全のため、操作を許すGroupのAllowlist（パス or 数値IDをカンマ区切り）
const ALLOW_GROUPS = new Set(
  (process.env.ALLOW_GROUPS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);

function h() {
  return { "PRIVATE-TOKEN": GITLAB_TOKEN, "Content-Type": "application/json" };
}
const enc = encodeURIComponent;
async function api(path: string, init: RequestInit = {}) {
  const r = await fetch(`${GITLAB_BASE_URL}${path}`, {
    ...init,
    headers: { ...h(), ...(init.headers || {}) },
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}\n${t}`);
  return t ? JSON.parse(t) : {};
}
async function resolveGroupId(input: string) {
  if (/^\d+$/.test(input)) return Number(input);
  const g = await api(`/groups/${enc(input)}`);
  return g.id as number;
}
function assertAllowed(group: string) {
  if (ALLOW_GROUPS.size === 0) return; // Allowlist未設定ならスキップ（検証用）
  const key = group.toLowerCase();
  const ok = [...ALLOW_GROUPS].some(
    (g) => key === g || key.endsWith(`/${g}`) || g === key
  );
  if (!ok) throw new Error(`Group '${group}' は許可されていません`);
}

// ========== Tools ==========

// 1) プロジェクト作成（README初期化＋既定ブランチ調整）
server.registerTool(
  "gitlab_create_project",
  {
    title: "Create GitLab Project",
    description: "指定Group配下に新規プロジェクトを作成する",
    inputSchema: {
      group: z.string().describe("groupパス or 数値ID（例: tutor/infra）"),
      name: z.string().min(1),
      visibility: z.enum(["private", "internal", "public"]).default("private"),
      description: z.string().optional(),
      initialize_with_readme: z.boolean().default(true),
      default_branch: z.string().default("main"),
      use_custom_template: z.boolean().default(false),
      template_project_id: z.number().int().optional(),
    },
  },
  async (p: any) => {
    assertAllowed(p.group);
    const namespace_id = await resolveGroupId(p.group);

    const body: any = {
      name: p.name,
      namespace_id,
      visibility: p.visibility,
      description: p.description,
      initialize_with_readme: p.initialize_with_readme,
    };
    if (p.use_custom_template && p.template_project_id) {
      body.use_custom_template = true;
      body.template_project_id = p.template_project_id;
    }

    const proj = await api(`/projects`, {
      method: "POST",
      body: JSON.stringify(body),
    });

    // 既定ブランチ設定（失敗しても致命的ではないのでtry-catch）
    try {
      await api(`/projects/${proj.id}`, {
        method: "PUT",
        body: JSON.stringify({ default_branch: p.default_branch }),
      });
    } catch {}

    return {
      content: [
        {
          type: "text",
          text: `✅ Created ${proj.path_with_namespace}\n${proj.web_url}`,
        },
      ],
    };
  }
);

// 2) MR（開いてるやつ）一覧
server.registerTool(
  "gitlab_list_open_mrs",
  {
    title: "List Open MRs",
    description: "指定プロジェクトのオープンMRを取得する",
    inputSchema: {
      projectId: z.union([z.number().int(), z.string()]),
      targetBranch: z.string().optional(),
      search: z.string().optional(),
    },
  },
  async (p: any) => {
    const url = new URL(
      `${GITLAB_BASE_URL}/projects/${enc(String(p.projectId))}/merge_requests`
    );
    url.searchParams.set("state", "opened");
    if (p.targetBranch) url.searchParams.set("target_branch", p.targetBranch);
    if (p.search) url.searchParams.set("search", p.search);
    const mrs = await api(url.pathname + "?" + url.searchParams.toString());
    return { content: [{ type: "text", text: JSON.stringify(mrs, null, 2) }] };
  }
);

// 3) MRにコメント追加
server.registerTool(
  "gitlab_add_mr_note",
  {
    title: "Comment on MR",
    description: "指定MRにコメントを追加する",
    inputSchema: {
      projectId: z.union([z.number().int(), z.string()]),
      mrIid: z.number().int().describe("MRのIID（プロジェクト内の通し番号）"),
      body: z.string().min(1),
    },
  },
  async (p: any) => {
    const r = await api(
      `/projects/${enc(String(p.projectId))}/merge_requests/${p.mrIid}/notes`,
      { method: "POST", body: JSON.stringify({ body: p.body }) }
    );
    return {
      content: [{ type: "text", text: `📝 Commented: ${JSON.stringify(r)}` }],
    };
  }
);
