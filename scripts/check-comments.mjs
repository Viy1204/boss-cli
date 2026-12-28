import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const lineBreak = /[\r\n\u2028\u2029]/;
const controlHeads = new Set(['if', 'while', 'for', 'with', 'catch', 'switch']);
const beforeExpression = new Set([
  'return', 'throw', 'case', 'delete', 'void', 'typeof', 'new', 'in', 'instanceof',
  'yield', 'await', 'else', 'do', 'of', 'default', 'extends'
]);

function lineEnd(source, start) {
  let end = start;
  while (end < source.length && !lineBreak.test(source[end])) end++;
  return end;
}

function blockEnd(source, start, delimiter) {
  const end = source.indexOf(delimiter, start);
  if (end < 0) throw new Error('Missing ' + delimiter + ' at offset ' + start);
  return end + delimiter.length;
}

function quotedEnd(source, start) {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '\\') i++;
    else if (source[i] === source[start]) return i + 1;
  }
  throw new Error('Unterminated string at offset ' + start);
}

function regexEnd(source, start) {
  let inClass = false;
  for (let i = start + 1; i < source.length && !lineBreak.test(source[i]); i++) {
    const ch = source[i];
    if (ch === '\\') i++;
    else if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      while (/[a-z]/i.test(source[i + 1] ?? '')) i++;
      return i + 1;
    }
  }
  return null;
}

function jsxEnd(source, start, comments) {
  let depth = 0;
  let tag = false;
  let closing = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') {
      i = scanJsComments(source, true, i + 1, comments);
    } else if (tag && (ch === "'" || ch === '"')) {
      i = blockEnd(source, i + 1, ch) - 1;
    } else if (!tag && ch === '<') {
      closing = source[i + 1] === '/';
      tag = true;
    } else if (tag && ch === '>') {
      if (closing) depth--;
      else if (source[i - 1] !== '/') depth++;
      if (!depth) return i + 1;
      tag = false;
    }
  }
  throw Error('Unterminated JSX at ' + start);
}

export function scanJsComments(source, jsx = false, start = 0, output) {
  const comments = [];
  const templateBraceDepths = [];
  const controlParens = [];
  const blockBraces = [];
  const word = /[$_\p{ID_Start}][$\p{ID_Continue}]*/uy;
  let canStartRegex = true;
  let inTemplate = false;
  let previous = '';
  let i = start;
  if (!start && source.startsWith('#!')) {
    i = lineEnd(source, 0);
    comments.push({ start: 0, end: i });
  }
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (inTemplate) {
      if (ch === '\\') i += 2;
      else if (ch === '`') {
        inTemplate = false;
        canStartRegex = false;
        previous = 'value';
        i++;
      } else if (ch === '$' && next === '{') {
        templateBraceDepths.push(0);
        inTemplate = false;
        canStartRegex = true;
        previous = '(';
        i += 2;
      } else i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '/' && (next === '/' || next === '*')) {
      const end = next === '/' ? lineEnd(source, i + 2) : blockEnd(source, i + 2, '*/');
      comments.push({ start: i, end });
      i = end;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = quotedEnd(source, i);
      previous = 'value';
      canStartRegex = false;
      continue;
    }
    if (jsx && ch === '<' && canStartRegex && /^<(?:>|[a-zA-Z_$][\w.$:-]*(?:\s|\/?>))/.test(source.slice(i)) &&
        !/^<\w+>\s*\([^)]*\)\s*=>/.test(source.slice(i))) {
      i = jsxEnd(source, i, comments);
      previous = 'value';
      canStartRegex = false;
      continue;
    }
    if (ch === '/' && canStartRegex) {
      const end = regexEnd(source, i);
      if (end !== null) {
        i = end;
        canStartRegex = false;
        previous = 'value';
        continue;
      }
    }
    word.lastIndex = i;
    const token = word.exec(source);
    if (token) {
      const name = token[0];
      const member = previous === '.';
      canStartRegex = !member && beforeExpression.has(name);
      previous = member ? 'value' : previous === 'for' && name === 'await' ? 'for' : name;
      i = word.lastIndex;
      continue;
    }
    if (ch === '(') {
      controlParens.push(controlHeads.has(previous));
      canStartRegex = true;
    } else if (ch === ')') {
      canStartRegex = controlParens.pop() ?? false;
    } else if (ch === '{') {
      if (templateBraceDepths.length) templateBraceDepths[templateBraceDepths.length - 1]++;
      blockBraces.push(['', ')', ';', '{', '}', 'else', 'do', 'try', 'finally'].includes(previous));
      canStartRegex = true;
    } else if (ch === '}') {
      if (output && !blockBraces.length && !templateBraceDepths.length) {
        output.push(...comments);
        return i;
      }
      if (templateBraceDepths.at(-1) === 0) {
        templateBraceDepths.pop();
        inTemplate = true;
      } else {
        if (templateBraceDepths.length) templateBraceDepths[templateBraceDepths.length - 1]--;
        canStartRegex = blockBraces.pop() ?? false;
      }
    } else if ((ch === '+' || ch === '-') && next === ch) {
      i++;
    } else if (ch !== '!') {
      canStartRegex = ch !== ']' && ch !== '.' && !/[0-9]/.test(ch);
    }
    previous = ch;
    i++;
  }
  if (output) throw Error('Unterminated JSX expression');
  if (inTemplate || templateBraceDepths.length) throw new Error('Unterminated template');
  return comments;
}

function scanShellComments(source) {
  const comments = [];
  const heredocs = [];
  let arithmetic = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\n' && heredocs.length) {
      for (const { delimiter, tabs } of heredocs) {
        for (;;) {
          const start = i + 1;
          if (start >= source.length) throw new Error('Unterminated heredoc ' + delimiter);
          i = lineEnd(source, start);
          const line = source.slice(start, i);
          if ((tabs ? line.replace(/^\t+/, '') : line) === delimiter) break;
        }
      }
      heredocs.length = 0;
    } else if (ch === '\\') {
      i++;
    } else if (ch === "'") {
      i = blockEnd(source, i + 1, "'") - 1;
    } else if (ch === '"') {
      i = quotedEnd(source, i) - 1;
    } else if (ch === '#' && (!i || /[\s;()|&<>]/.test(source[i - 1]))) {
      const end = lineEnd(source, i);
      comments.push({ start: i, end });
      i = end - 1;
    } else if (source.startsWith('((', i) && !arithmetic) {
      arithmetic = 2;
      i++;
    } else if (arithmetic) {
      if (ch === '(') arithmetic++;
      if (ch === ')') arithmetic--;
    } else if (source.startsWith('<<<', i)) {
      i += 2;
    } else if (source.startsWith('<<', i)) {
      const match = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([\w.-]+))/.exec(source.slice(i));
      if (!match) continue;
      const [, indent, single, double, bare] = match;
      if (/^\d+$/.test(bare) && /(?:^|\n)[ \t]*\d+[ \t]*$/.test(source.slice(0, i))) continue;
      heredocs.push({ delimiter: single ?? double ?? bare, tabs: indent === '-' });
      i += match[0].length - 1;
    }
  }
  return comments;
}

function scanYamlComments(source) {
  const comments = [];
  let quote = '';
  let block = null;
  let offset = 0;
  for (const line of source.split('\n')) {
    const base = offset;
    offset += line.length + 1;
    const indent = line.search(/\S/);
    if (indent < 0) continue;
    if (block) {
      block.contentIndent ??= Math.max(block.parentIndent + 1, indent);
      if (indent >= block.contentIndent) continue;
      block = null;
    }
    let atStart = true;
    let parentIndent = indent;
    for (let i = indent; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (quote === '"' && ch === '\\') i++;
        else if (quote === "'" && line.startsWith("''", i)) i++;
        else if (ch === quote) {
          quote = '';
          atStart = false;
        }
      } else if (ch === '#' && (!i || /\s/.test(line[i - 1]))) {
        comments.push({ start: base + i, end: base + line.length });
        break;
      } else if (atStart && (ch === "'" || ch === '"')) {
        quote = ch;
      } else if (atStart && /^[|>](?:[+-]?[1-9]?|[1-9][+-])(?:\s+#.*|\s*)$/.test(line.slice(i))) {
        const width = line.slice(i).split(/\s/, 1)[0].match(/[1-9]/);
        block = { parentIndent, contentIndent: width ? parentIndent + Number(width[0]) : null };
        atStart = false;
      } else if (!/\s/.test(ch)) {
        if (atStart && ch === '-' && /^-\s+[^|>\s]/.test(line.slice(i))) {
          parentIndent = i + 1 + line.slice(i + 1).search(/\S/);
        }
        atStart = '[{,'.includes(ch) || ((ch === ':' || (atStart && ch === '-')) && /\s/.test(line[i + 1] ?? ''));
      }
    }
  }
  if (quote) throw Error('Unterminated YAML string');
  return comments;
}

function scanCssComments(source) {
  const comments = [];
  for (let i = 0; i < source.length; i++) {
    if (source.startsWith('/*', i)) {
      const end = blockEnd(source, i + 2, '*/');
      comments.push({ start: i, end });
      i = end - 1;
    } else if (source[i] === '\\') {
      i++;
    } else if (source[i] === '"' || source[i] === "'") {
      i = quotedEnd(source, i) - 1;
    } else if (source.slice(i, i + 4).toLowerCase() === 'url(' && !/[\w-]/.test(source[i - 1] ?? '')) {
      i += 4;
      while (/\s/.test(source[i] ?? '')) i++;
      if (source[i] === '"' || source[i] === "'") i = quotedEnd(source, i) - 1;
      else while (i < source.length && source[i] !== ')') i += source[i] === '\\' ? 2 : 1;
    }
  }
  return comments;
}

function scanHtmlComments(source) {
  const comments = [];
  let i = 0;
  while ((i = source.indexOf('<', i)) !== -1) {
    if (source.startsWith('<!--', i)) {
      const end = blockEnd(source, i + 4, '-->');
      comments.push({ start: i, end });
      i = end;
      continue;
    }
    const tag = /^<(\/?)([a-z][\w:-]*)\b/i.exec(source.slice(i));
    if (!tag) {
      i++;
      continue;
    }
    i += tag[0].length;
    while (i < source.length && source[i] !== '>') {
      const ch = source[i++];
      if (ch === '"' || ch === "'") i = blockEnd(source, i, ch);
    }
    i++;
    const name = tag[2].toLowerCase();
    if (tag[1] || (name !== 'script' && name !== 'style')) continue;
    const close = new RegExp('</' + name + '\\s*>', 'ig');
    close.lastIndex = i;
    const end = close.exec(source)?.index ?? source.length;
    const scan = name === 'script' ? scanJsComments : scanCssComments;
    for (const comment of scan(source.slice(i, end))) {
      comments.push({ start: i + comment.start, end: i + comment.end });
    }
    i = close.lastIndex || source.length;
  }
  return comments;
}


export function scan(file, source) {
  const ext = path.extname(file).toLowerCase();
  if (/^\.[cm]?[jt]sx?$/.test(ext)) return scanJsComments(source, ext.endsWith('x'));
  if (ext === '.css') return scanCssComments(source);
  if (['.html', '.htm', '.svg'].includes(ext)) return scanHtmlComments(source);
  if (['.sh', '.bash'].includes(ext)) return scanShellComments(source);
  if (['.yaml', '.yml'].includes(ext)) {
    const comments = scanYamlComments(source);
    if (file.startsWith('.github/workflows/')) {
      for (const match of source.matchAll(/^( *)run: *[|>][-+]? *(?:#.*)?\n((?:\1 +[^\n]*(?:\n|$)|\n)+)/gm)) {
        const offset = match.index + match[0].length - match[2].length;
        const indent = match[2].match(/^ +(?=\S)/m)?.[0].length ?? 0;
        const shifts = [];
        let removed = 0;
        const shell = match[2].split('\n').map(line => {
          const cut = Math.min(indent, line.match(/^ */)[0].length);
          removed += cut;
          shifts.push(offset + removed);
          return line.slice(cut);
        }).join('\n');
        for (const { start, end } of scanShellComments(shell)) {
          const shift = shifts[shell.slice(0, start).split('\n').length - 1];
          comments.push({ start: start + shift, end: end + shift });
        }
      }
    }
    return comments.sort((a, b) => a.start - b.start);
  }
  if (path.basename(file) === 'Dockerfile') return [...source.matchAll(/^[ \t]*(#.*)$/gm)].map(m => ({
    start: m.index + m[0].indexOf('#'), end: m.index + m[0].length
  }));
  throw Error('Unsupported file: ' + file);
}

export function* sources(root, dir = '') {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const file = dir ? dir + '/' + entry.name : entry.name;
    if (['.git', 'node_modules', '.next'].includes(entry.name) ||
        ['dist', 'scripts/guard-out.js'].includes(file) ||
        /^docs\/research\/boss-online-js\/\d{4}-\d{2}-\d{2}\/raw$/.test(file)) continue;
    if (entry.isSymbolicLink()) throw Error('Linked input: ' + file);
    if (entry.isDirectory()) yield* sources(root, file);
    else if (/\.(?:[cm]?[jt]sx?|css|html?|svg|sh|bash|ya?ml)$/i.test(file) || entry.name === 'Dockerfile') yield file;
  }
}

const decisions = new Map(Object.entries({
  '.claude/skills/verify/verify.cjs': [
    '// 输入法可能随无头浏览器启动并持有沙箱日志。只关闭本次浏览器直接创建且日志时间吻合的实例。'
  ],
  'scripts/deploy.mjs': [
    '#!/usr/bin/env node'
  ],
  'scripts/session-delivery/normalize.mjs': [
    '#!/usr/bin/env node'
  ],
  'skills/boss-frontend-analysis/scripts/capture_boss_frontend.mjs': [
    '#!/usr/bin/env node'
  ],
  'src/browser/cdp_browser.ts': [
    '// WMI 已创建进程，端口超时再启动会争用同一 profile。',
    '// proc.unref() 不释放 stdio，管道还必须排空并单独 unref。'
  ],
  'src/cli/index.ts': [
    '#!/usr/bin/env node'
  ],
  'src/common/boss_page_guards.ts': [
    '// evaluateOnNewDocument 不覆盖已经加载的文档。'
  ],
  'src/common/c_resume_capture.ts': [
    '// 残留旧面板排在前面，新打开的 iframe 排在最后。',
    '// 拉高视口后 canvas 正文需要时间重绘；这段等待缺失时容易截到白图。'
  ],
  'src/toolset/action.ts': [
    '// 最小化时 canvas 可能停止绘制，截图前需恢复渲染。'
  ],
  'src/toolset/normal-search.ts': [
    '// 手柄重叠后 DOM 下标不能再区分上下限。',
    '// 搜索详情的身份在 .resume-simple-box 上，外层 right-side 和内层 item-detail 不是独立人选。',
    '/** 标题不是耗尽证据；只接受当前弹层明确不足且确认不可用。 */',
    '// dry-run 只预览当前模式，不能修改全局持久选择。'
  ]
}));

export function checkSource(file, source) {
  const allowed = new Set(decisions.get(file));
  const text = source.replaceAll('\r\n', '\n');
  let lines = 0;
  const comments = scan(file, text);
  for (const { start, end } of comments) {
    const raw = text.slice(start, end);
    const line = text.slice(0, start).split(lineBreak).length;
    if (!allowed.delete(raw)) throw Error(file + ':' + line + ' unapproved comment');
    lines += raw.split(lineBreak).length;
  }
  return { count: comments.length, lines };
}

export function check(root) {
  let count = 0;
  let lines = 0;
  let files = 0;
  for (const file of sources(root)) {
    try {
      const result = checkSource(file, readFileSync(path.join(root, file), 'utf8'));
      count += result.count;
      lines += result.lines;
      files++;
    } catch (error) {
      throw Error(file + ': ' + error.message, { cause: error });
    }
  }
  if (!files || count > 15 || lines > 15) throw Error('Comment budget exceeded or empty scope: ' + count + ' comments, ' + lines + ' lines');
  return { count, lines, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { count, lines, files } = check(process.cwd());
  console.log('BOSS_COMMENTS_PASS ' + count + '/15 comments ' + lines + '/15 lines ' + files + ' files');
}
