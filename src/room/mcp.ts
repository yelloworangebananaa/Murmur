// The team tools over MCP (Streamable HTTP, stateless) for agent CLIs on this computer. Each agent turn gets its own
// random bearer token, kept in memory only and dropped when the turn ends; the token says which agent is calling.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { newToken } from '../shared.ts';
import { TEAM_TOOLS, type TeamCall } from './tools.ts';

export const MCP_TOKEN_ENV = 'OVERPRINT_MCP_TOKEN';
const MAX_BODY = 1 << 20;
const digest = (s: string) => createHash('sha256').update(s).digest();

export function createMcp() {
  const turns = new Set<{ hash: Buffer; call: TeamCall }>();
  // Compares against every live token in constant time.
  const find = (header: string | undefined) => {
    const h = digest(/^Bearer (\S+)$/i.exec(header ?? '')?.[1] ?? '');
    let hit: { call: TeamCall } | undefined;
    for (const t of turns) if (timingSafeEqual(t.hash, h)) hit = t;
    return hit;
  };
  return {
    open(call: TeamCall) {
      const token = newToken(), t = { hash: digest(token), call };
      turns.add(t);
      return { token, close: () => { turns.delete(t); } };
    },
    async handle(req: IncomingMessage, res: ServerResponse) {
      const fail = (code: number, message: string, headers = {}) => {
        res.writeHead(code, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
      };
      const turn = find(req.headers.authorization);
      if (!turn) return fail(401, 'this token is wrong or its turn is over', { 'www-authenticate': 'Bearer' });
      if (req.method !== 'POST') return fail(405, 'POST only', { allow: 'POST' });
      let raw = '', body: unknown;
      for await (const c of req.setEncoding('utf8')) if (raw.length <= MAX_BODY) raw += c; // read on past the limit, so the sender gets the answer
      if (raw.length > MAX_BODY) return fail(413, 'too big');
      try { body = JSON.parse(raw); } catch { return fail(400, 'not JSON'); }
      const server = new Server({ name: 'overprint', version: '1.0.0' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TEAM_TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.schema as { type: 'object' } })) }));
      server.setRequestHandler(CallToolRequestSchema, async r => {
        const { ok, text } = turns.has(turn as any) ? await turn.call(r.params.name, r.params.arguments) : { ok: false, text: 'your turn is over' };
        return { content: [{ type: 'text', text }], isError: !ok };
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    },
  };
}
