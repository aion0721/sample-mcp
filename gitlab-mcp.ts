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
