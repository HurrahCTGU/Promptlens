/**
 * 容错 JSON 解析。
 *
 * 模型输出常常不完整（流式中断、夹杂代码块、尾部逗号），这里提供一个
 * "尽力而为"的扫描器：能在 JSON 尚未闭合时就把已经出现的字段读出来，
 * 从而让界面在流式生成过程中实时显示结构化内容。
 */

export interface JsonNode {
  kind: 'object' | 'array' | 'string' | 'literal' | 'unknown';
  /** 字符串或字面量的值（可能不完整） */
  value?: unknown;
  /** 该值是否尚未闭合 */
  partial?: boolean;
  /** 对象的键顺序 */
  keys?: string[];
  children?: Record<string, JsonNode>;
  items?: JsonNode[];
}

const WHITESPACE = /\s/;
const LITERAL_END = /[,}\]\s]/;

function scanString(src: string, start: number): { text: string; end: number; done: boolean } {
  let i = start + 1;
  let out = '';
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const next = src[i + 1];
      if (next === undefined) return { text: out, end: i, done: false };
      switch (next) {
        case 'n':
          out += '\n';
          break;
        case 't':
          out += '\t';
          break;
        case 'r':
          out += '\r';
          break;
        case 'b':
          out += '\b';
          break;
        case 'f':
          out += '\f';
          break;
        case 'u': {
          const hex = src.slice(i + 2, i + 6);
          if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) {
            if (i + 6 > src.length) return { text: out, end: i, done: false };
            out += '\uFFFD';
          } else {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
          }
          break;
        }
        default:
          out += next;
      }
      i += 2;
      continue;
    }
    if (c === '"') return { text: out, end: i + 1, done: true };
    out += c;
    i += 1;
  }
  return { text: out, end: i, done: false };
}

function coerceLiteral(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : raw;
}

/** 扫描一段（可能不完整的）JSON 文本 */
export function scanJson(src: string): { root: JsonNode; complete: boolean } {
  const text = stripFences(src);
  const start = text.indexOf('{');
  const bracketStart = text.indexOf('[');
  const begin =
    start < 0 ? bracketStart : bracketStart < 0 ? start : Math.min(start, bracketStart);
  if (begin < 0) return { root: { kind: 'unknown' }, complete: false };

  let i = begin;

  const skipWs = () => {
    while (i < text.length && WHITESPACE.test(text[i])) i += 1;
  };

  const parseValue = (): JsonNode => {
    skipWs();
    if (i >= text.length) return { kind: 'unknown', partial: true };
    const c = text[i];

    if (c === '{') {
      i += 1;
      const node: JsonNode = { kind: 'object', keys: [], children: {} };
      skipWs();
      if (text[i] === '}') {
        i += 1;
        return node;
      }
      while (i < text.length) {
        skipWs();
        if (text[i] === '}') {
          i += 1;
          return node;
        }
        if (text[i] !== '"') {
          // 非法字符，跳过以保持容错
          i += 1;
          continue;
        }
        const key = scanString(text, i);
        i = key.end;
        if (!key.done) {
          node.partial = true;
          break;
        }
        skipWs();
        if (text[i] === ':') i += 1;
        const value = parseValue();
        node.keys!.push(key.text);
        node.children![key.text] = value;
        skipWs();
        if (text[i] === ',') {
          i += 1;
          continue;
        }
        if (text[i] === '}') {
          i += 1;
          return node;
        }
        if (i >= text.length) {
          node.partial = true;
          break;
        }
        i += 1;
      }
      node.partial = node.partial ?? i >= text.length;
      return node;
    }

    if (c === '[') {
      i += 1;
      const node: JsonNode = { kind: 'array', items: [] };
      skipWs();
      if (text[i] === ']') {
        i += 1;
        return node;
      }
      while (i < text.length) {
        skipWs();
        if (text[i] === ']') {
          i += 1;
          return node;
        }
        const value = parseValue();
        node.items!.push(value);
        skipWs();
        if (text[i] === ',') {
          i += 1;
          continue;
        }
        if (text[i] === ']') {
          i += 1;
          return node;
        }
        if (i >= text.length) {
          node.partial = true;
          break;
        }
        i += 1;
      }
      return node;
    }

    if (c === '"') {
      const str = scanString(text, i);
      i = str.end;
      return { kind: 'string', value: str.text, partial: !str.done };
    }

    let literal = '';
    while (i < text.length && !LITERAL_END.test(text[i])) {
      literal += text[i];
      i += 1;
    }
    if (!literal) {
      i += 1;
      return { kind: 'unknown', partial: true };
    }
    return { kind: 'literal', value: coerceLiteral(literal), partial: i >= text.length };
  };

  const root = parseValue();
  return { root, complete: !root.partial };
}

function stripFences(src: string): string {
  let text = src.trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)(?:```|$)/i);
  if (fence) text = fence[1].trim();
  return text;
}

/** 把节点树转成普通 JS 值（未闭合的字符串按已有内容返回） */
export function toValue(node: JsonNode | undefined): unknown {
  if (!node) return undefined;
  switch (node.kind) {
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const key of node.keys ?? []) out[key] = toValue(node.children?.[key]);
      return out;
    }
    case 'array':
      return (node.items ?? []).map(toValue);
    case 'string':
    case 'literal':
      return node.value;
    default:
      return undefined;
  }
}

/**
 * 宽松解析：优先用 JSON.parse，失败则退回扫描器。
 * 返回 null 表示完全没有可解析的 JSON。
 */
export function parseLoose(src: string): unknown | null {
  const text = stripFences(src);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    const candidate = text.slice(start, end + 1);
    try {
      return JSON.parse(candidate);
    } catch {
      /* 继续尝试修复常见问题 */
    }
    try {
      // 去掉对象/数组的尾随逗号
      return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      /* 退回扫描器 */
    }
  }
  const { root } = scanJson(src);
  const value = toValue(root);
  return value && typeof value === 'object' ? value : null;
}

/** 按路径读取节点，如 readNode(root, 'subject.details') */
export function readNode(root: JsonNode | undefined, path: string): JsonNode | undefined {
  let node = root;
  for (const key of path.split('.')) {
    if (!node) return undefined;
    if (node.kind === 'object') node = node.children?.[key];
    else if (node.kind === 'array') node = node.items?.[Number(key)];
    else return undefined;
  }
  return node;
}
