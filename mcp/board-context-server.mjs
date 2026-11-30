import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ErrorCode, GetPromptRequestSchema, ListPromptsRequestSchema,
  ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, McpError, ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { validateContext } from './validate-context.mjs';

const maxBytes = 5 * 1024 * 1024;
const uri = 'solocanvas://board/context';
const mimeType = 'application/json';
const architecturePrompt = {
  name: 'ask-architecture',
  description: 'Give your MCP client your question and the full board snapshot selected at startup.',
  arguments: [{ name: 'question', description: 'What would you like to know about this architecture?', required: true }],
};
// Convert malformed wire arguments to the same protocol error as invalid prompt values.
const promptRequest = GetPromptRequestSchema.extend({
  params: GetPromptRequestSchema.shape.params.catch(() => {
    throw new McpError(ErrorCode.InvalidParams, 'Invalid prompt parameters.');
  }),
});

function checkSnapshot(text) {
  let parsedMembers = 0;
  const value = JSON.parse(text, (_key, item) => {
    if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      parsedMembers += Object.keys(item).length;
    }
    return item;
  });
  validateContext(value);

  // JSON.parse discards earlier duplicate members. The raw text we serve must
  // contain only the members that passed validation, including inside arrays.
  let quoted = false;
  let textMembers = 0;
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++;
    else if (text[i] === '"') quoted = !quoted;
    else if (!quoted && text[i] === ':') textMembers++;
  }
  if (textMembers !== parsedMembers) throw new Error('Duplicate JSON member.');
}

async function readSnapshot(filePath) {
  // Nonblocking open lets a mistakenly chosen pipe be rejected by stat.
  const file = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error('Invalid snapshot file.');
    // Read one extra byte to detect growth without allocating beyond the limit.
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error('Snapshot size changed.');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, offset));
    checkSnapshot(text);
    return text;
  } finally {
    await file.close();
  }
}

async function serve(text) {
  const snapshot = { uri, mimeType, text };
  const server = new Server({ name: 'solocanvas-board-context', version: '0.1.0' }, {
    capabilities: { resources: {}, prompts: {} },
  });
  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: [{ uri, name: 'SoloCanvas board context', mimeType }],
  }));
  server.setRequestHandler(ListResourceTemplatesRequestSchema, () => ({ resourceTemplates: [] }));
  server.setRequestHandler(ReadResourceRequestSchema, request => {
    if (request.params.uri !== uri) throw new McpError(-32002, 'Resource not found.');
    return { contents: [snapshot] };
  });
  server.setRequestHandler(ListPromptsRequestSchema, () => ({ prompts: [architecturePrompt] }));
  server.setRequestHandler(promptRequest, ({ params }) => {
    if (params.name !== architecturePrompt.name) throw new McpError(ErrorCode.InvalidParams, 'Unknown prompt.');
    const args = params.arguments;
    if (!args || Object.keys(args).length !== 1 || typeof args.question !== 'string' || !args.question.trim()) {
      throw new McpError(ErrorCode.InvalidParams, 'Supply one nonblank question.');
    }
    return { messages: [
      { role: 'user', content: { type: 'text', text: args.question } },
      { role: 'user', content: { type: 'resource', resource: snapshot } },
    ] };
  });
  await server.connect(new StdioServerTransport());
}

if (process.argv.length !== 3) {
  console.error('Usage: node mcp/board-context-server.mjs <board-context.json>');
  process.exitCode = 1;
} else {
  try {
    await serve(await readSnapshot(process.argv[2]));
  } catch {
    console.error('Unable to open the board context. Choose a valid UTF-8 SoloCanvas board-context export of up to 5 MiB.');
    process.exitCode = 1;
  }
}
