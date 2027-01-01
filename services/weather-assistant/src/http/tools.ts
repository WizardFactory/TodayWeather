import { CLIENT_CAPABILITIES_META_KEY, ProtocolError, Server } from '@modelcontextprotocol/server';
import type { AuthInfo, ClientCapabilities, ServerContext } from '@modelcontextprotocol/server';
import { operationDefinitions } from '../schema.js';
import type { Language, Operation, Result } from '../schema.js';
import { ContractError, parseCall } from '../validation.js';
import { cardHtml, cardMime, cardResource, cardUri, uiExtension } from './card.js';

export const currentVersion = '2026-07-28';
export const legacyVersion = '2025-11-25';
export const mcpPath = '/mcp/v1';
export const googlePath = '/mcp/google/v1';
export const nativePath = '/v1/places/resolve';
export const serverInfo = { name: 'todayweather', version: '1.0.0' };

const descriptions: Record<Operation, string> = {
  resolve_location: 'Identify a public city or landmark before looking up weather. Supply a public name with optional country and locality or a choice reference returned by this service. Use language en, es, ja, de, pt, fr or ko.',
  get_weather: 'Read current observations, daily forecasts and supported life indices. Hourly results are timestamped samples with possible gaps. Supply a public place or choice reference and time. Daily temperatures can include min and max.',
  get_precipitation: 'Check rain or snow for a place and time. The answer distinguishes confirmed wet periods, the first observed or forecast wet sample and onset when evidence supports it.',
  get_air_quality: 'Check a place and time for the specified pollutant and air quality standard. The answer identifies the standard and any missing evidence.',
  get_activity_advice: 'Ask about an outdoor activity, clothing or an umbrella for a place and time. Recommendations require sufficient evidence and an approved policy.',
  compare_locations: 'Compare two to five places for one time and criterion. For numerical comparisons, supply the desired higher or lower direction to request a preference.',
};

const discoveryExamples: Record<Operation, Record<Language, string>> = {
  resolve_location: {
    en: 'Find Disneyland Paris.',
    es: '¿Dónde está Disneyland París?',
    ja: 'ディズニーランド・パリはどこ？',
    de: 'Wo liegt Disneyland Paris?',
    pt: 'Onde fica a Disneyland de Paris?',
    fr: 'Où est Disneyland Paris ?',
    ko: '파리 디즈니랜드는 어디야?',
  },
  get_weather: {
    en: 'How is the weather in Seoul now?',
    es: '¿Qué tiempo hace ahora en Seúl?',
    ja: '今のソウルの天気は？',
    de: 'Wie ist gerade das Wetter in Seoul?',
    pt: 'Como está o tempo em Seul agora?',
    fr: 'Quel temps fait-il à Séoul en ce moment ?',
    ko: '지금 서울 날씨 어때?',
  },
  get_precipitation: {
    en: 'Will it rain in Seoul tomorrow?',
    es: '¿Lloverá mañana en Seúl?',
    ja: '明日のソウルは雨が降る？',
    de: 'Regnet es morgen in Seoul?',
    pt: 'Vai chover em Seul amanhã?',
    fr: 'Va-t-il pleuvoir à Séoul demain ?',
    ko: '내일 서울에 비 와?',
  },
  get_air_quality: {
    en: 'What is the PM2.5 level in Seoul now?',
    es: '¿Cuál es el nivel actual de PM2,5 en Seúl?',
    ja: '今のソウルのPM2.5濃度は？',
    de: 'Wie hoch ist die PM2,5-Belastung in Seoul gerade?',
    pt: 'Qual é o nível de PM2,5 em Seul agora?',
    fr: 'Quel est le niveau de PM2,5 à Séoul en ce moment ?',
    ko: '지금 서울 초미세먼지 농도 어때?',
  },
  get_activity_advice: {
    en: 'Should I take an umbrella in Seoul tomorrow?',
    es: '¿Me llevo un paraguas mañana en Seúl?',
    ja: '明日のソウルでは傘を持っていった方がいい？',
    de: 'Brauche ich morgen in Seoul einen Regenschirm?',
    pt: 'Preciso de guarda-chuva em Seul amanhã?',
    fr: 'Faut-il prendre un parapluie à Séoul demain ?',
    ko: '내일 서울에서 우산 챙길까?',
  },
  compare_locations: {
    en: 'Warmer tomorrow: Seoul or Busan?',
    es: '¿Más calor mañana en Seúl o Busan?',
    ja: '明日はソウルと釜山、どっちが暖かい？',
    de: 'Morgen wärmer in Seoul oder Busan?',
    pt: 'Amanhã faz mais calor em Seul ou Busan?',
    fr: 'Plus chaud à Séoul ou à Busan demain ?',
    ko: '내일 서울과 부산 중 어디가 더 따뜻해?',
  },
};

function toolDescription(name: Operation) {
  const examples = Object.entries(discoveryExamples[name]).map(([language, example]) => language + ': ' + example);
  return [descriptions[name] + ' Examples:', ...examples].join('\n');
}

function tools(google: boolean, card: boolean) {
  return operationDefinitions.map(({ name, annotations, inputSchema, outputSchema }) => ({
    name, description: toolDescription(name),
    annotations: { ...annotations, openWorldHint: true },
    inputSchema,
    ...(google ? {} : { outputSchema }),
    ...(card ? { _meta: { ui: { resourceUri: cardUri } } } : {}),
  }));
}

export const googleSnapshot = {
  ...serverInfo,
  protocolVersion: legacyVersion,
  instructions: 'Read public weather, resolve places, and compare supported evidence. Results include coverage and limitations.',
  tools: tools(true, false),
};

export function supportsCard(capabilities: ClientCapabilities | undefined) {
  const extension = capabilities?.extensions?.[uiExtension];
  return Array.isArray(extension?.mimeTypes) && extension.mimeTypes.includes(cardMime);
}

interface ToolSurface {
  google: boolean;
  cards: boolean;
  versions: string[];
  execute: (call: ReturnType<typeof parseCall>, auth: AuthInfo | undefined, signal: AbortSignal) => Promise<Result>;
}

export function createToolServer(surface: ToolSurface) {
  const server = new Server(serverInfo, {
    supportedProtocolVersions: surface.versions,
    instructions: googleSnapshot.instructions,
    capabilities: {
      tools: {},
      ...(surface.cards && { resources: {}, extensions: { [uiExtension]: {} } }),
    },
  });
  server.onerror = () => {};
  const canRender = (caps: ClientCapabilities | undefined) =>
    surface.cards && supportsCard(caps ?? server.getClientCapabilities());

  // SDK 2.6 carries the validated keys at runtime, but emits an empty
  // RequestMetaEnvelope declaration for the context's dynamic keys.
  const requestCaps = (ctx: ServerContext) => {
    const meta = ctx.mcpReq.envelope as Record<string, ClientCapabilities | undefined> | undefined;
    return meta?.[CLIENT_CAPABILITIES_META_KEY];
  };
  server.setRequestHandler('tools/list', ({ params }, ctx) => {
    if (params?.cursor !== undefined) throw new ProtocolError(-32602, 'Invalid cursor');
    return { tools: surface.google ? googleSnapshot.tools : tools(false, canRender(requestCaps(ctx))) };
  });
  server.setRequestHandler('tools/call', async ({ params }, ctx) => {
    let result: Result;
    try {
      const call = parseCall({ name: params.name, arguments: params.arguments });
      result = await surface.execute(call, ctx.http?.authInfo, ctx.mcpReq.signal);
    } catch (error) {
      if (error instanceof ProtocolError) throw error;
      if (error instanceof ContractError && error.boundary === 'request') {
        throw new ProtocolError(-32602, 'Invalid tool parameters');
      }
      throw new ProtocolError(-32603, 'Weather request unavailable');
    }
    if (surface.google) return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    return {
      content: [{ type: 'text', text: result.summary + (result.detailUrl ? '\n' + result.detailUrl : '') }],
      structuredContent: result,
    };
  });
  if (surface.cards) {
    server.setRequestHandler('resources/list', ({ params }, ctx) => {
      if (params?.cursor !== undefined) throw new ProtocolError(-32602, 'Invalid cursor');
      return { resources: canRender(requestCaps(ctx)) ? [cardResource] : [] };
    });
    server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates: [] }));
    server.setRequestHandler('resources/read', ({ params }, ctx) => {
      if (!canRender(requestCaps(ctx))) {
        throw new ProtocolError(-32021, 'MCP Apps capability required', { requiredCapabilities: ['extensions.' + uiExtension] });
      }
      if (params.uri !== cardUri) throw new ProtocolError(-32002, 'Resource unavailable');
      return { contents: [{ ...cardResource, text: cardHtml }] };
    });
  }
  return server;
}
