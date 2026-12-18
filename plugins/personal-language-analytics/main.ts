const DEFAULT_K = 10;
const MAX_K = 100;
const PAGE_SIZE = 10;
const CAPACITY = 512;
const MAX_HAN_WORD = 4;
const MAX_PHRASE = 24;

type Board = 'words' | 'phrases';
const labels = { words: '词语', phrases: '短句' };
const boards: Board[] = ['words', 'phrases'];

function topK(board: Board): number {
  const raw = host.config.get(board + '_k')?.trim() ?? '';
  return /^-?\d+$/.test(raw) ? Math.max(1, Math.min(MAX_K, Number(raw))) : DEFAULT_K;
}

function restore(board: Board): Map<string, number> {
  const counts = new Map<string, number>();
  const entries = host.config.getJson<unknown>(board);
  if (!Array.isArray(entries)) return counts;
  for (const entry of entries) {
    if (!Array.isArray(entry)) continue;
    const [text, count] = entry;
    if (typeof text === 'string' && text && Number.isSafeInteger(count) && count > 0) {
      counts.set(text, count);
      if (counts.size === CAPACITY) break;
    }
  }
  return counts;
}

const counts = { words: restore('words'), phrases: restore('phrases') };
let recording = host.config.get('recording') === 'true';
let current: Board = 'words';
let page = 0;
let clearing = false;

function record(board: Board, terms: string[]): void {
  if (!terms.length) return;
  const table = counts[board];
  for (const term of terms) {
    // 满额时淘汰最低频项，同频先淘汰最早收录的，给新词句留出位置。
    if (!table.has(term) && table.size >= CAPACITY) {
      let victim = '';
      let min = Infinity;
      for (const [key, n] of table) {
        if (n < min) {
          victim = key;
          min = n;
          if (min === 1) break;
        }
      }
      table.delete(victim);
    }
    table.set(term, (table.get(term) ?? 0) + 1);
  }
  host.config.set(board, JSON.stringify([...table]));
}

function analyze(text: string): void {
  // 事件没有编辑器边界，不跨上屏拼接。含数字、邮箱或网址的提交整次略过。
  if (!text || text.length > 256 || /[\p{N}@＠]|:\/\/|[a-z]\.[a-z]/iu.test(text)) return;
  const words: string[] = [];
  const phrases: string[] = [];
  for (const part of text.toLowerCase().split(/[^\p{Script=Han}a-z \t]+/u)) {
    const clause = part.trim().replace(/[ \t]+/g, ' ');
    const tokens = clause.match(/\p{Script=Han}+|[a-z]+/gu);
    if (!tokens) continue;
    for (const token of tokens) {
      const length = [...token].length;
      const limit = /[a-z]/.test(token) ? 20 : MAX_HAN_WORD;
      if (length >= 2 && length <= limit) words.push(token);
    }
    const size = [...clause].length;
    const longHan = size > MAX_HAN_WORD && !/[a-z]/.test(clause);
    if (size <= MAX_PHRASE && (tokens.length > 1 || longHan)) {
      phrases.push(clause);
    }
  }
  record('words', words);
  record('phrases', phrases);
}

function button(key: string, label: string): XimeUiNode {
  return { type: 'button', key, label };
}

function percent(n: number, total: number): string {
  return (100 * n / total).toFixed(1) + '%';
}

function panel(): XimePanelState {
  if (clearing) {
    return { items: [], ui: [
      { type: 'section', label: '清空两个热榜？' },
      { type: 'text', value: '所有词语、短句及次数都将删除，无法撤销。Top-K 设置会保留。' },
      button('cancel', '取消'), button('confirm', '确认清空'),
    ] };
  }

  const k = topK(current);
  const other = current === 'words' ? 'phrases' : 'words';
  const entries = [...counts[current]];
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  // 占比的分母包括榜外记录，调整 Top-K 不改变占比。
  const ranked = entries
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, k);
  const pages = Math.ceil(ranked.length / PAGE_SIZE);
  page = Math.max(0, Math.min(page, pages - 1));
  const start = page * PAGE_SIZE;
  const ui: XimeUiNode[] = [
    { type: 'section', label: labels[current] + '热榜 · Top ' + k + (recording ? '' : ' · 已暂停') },
    button('switch', '查看' + labels[other] + '热榜'),
  ];
  if (total) {
    const hits = ranked.reduce((sum, [, n]) => sum + n, 0);
    ui.push({
      type: 'text', style: 'caption',
      value: `共 ${entries.length} 项 · ${total} 次 · 前 ${ranked.length} 项占 ${percent(hits, total)}`,
    });
    ranked.slice(start, start + PAGE_SIZE).forEach(([term, n], index) => {
      ui.push({ type: 'text', value: `${start + index + 1}.  ${term}   ${n} 次 · ${percent(n, total)}` });
    });
    if (pages > 1) {
      ui.push({ type: 'text', style: 'caption', value: `第 ${page + 1} / ${pages} 页` });
      if (page > 0) ui.push(button('prev', '上一页'));
      if (page + 1 < pages) ui.push(button('next', '下一页'));
    }
  } else {
    ui.push({ type: 'text', value: current === 'words'
      ? '暂无词语。试试一次上屏「明天」或「Hello」。'
      : '暂无短句。试试一次上屏「我们明天见」或「see you」。' });
  }
  ui.push(
    { type: 'divider' },
    { type: 'text', style: 'caption', value: '开启后在本机保存词句和次数，忽略粘贴。可在插件设置中分别调整 Top-K。' },
    recording ? button('pause', '暂停统计') : button('start', '开启统计'),
  );
  if (counts.words.size || counts.phrases.size) ui.push(button('clear', '清空两个热榜'));
  return { items: [], ui };
}

export default definePlugin({
  settings: {
    schema(): XimeUiNode[] {
      return boards.map(board => ({
        type: 'number', key: board + '_k', label: labels[board] + '热榜 Top-K',
        defaultValue: String(DEFAULT_K),
        helpText: `输入 1–${MAX_K} 的整数，留空默认显示 ${DEFAULT_K} 条。`,
      }));
    },
  },
  events: {
    onTextCommitted(e: XimeTextCommittedEvent): void {
      if (!recording || e.isPaste) return;
      analyze(e.committedText);
    },
  },
  panel: {
    state: panel,
    onAction({ actionId }: XimePanelActionEvent): void {
      if (clearing && actionId === 'confirm') {
        for (const board of boards) {
          host.config.remove(board);
          counts[board].clear();
        }
        page = 0;
      }
      clearing = actionId === 'clear';
      if (actionId === 'start' || actionId === 'pause') {
        recording = actionId === 'start';
        host.config.set('recording', String(recording));
      } else if (actionId === 'switch') {
        current = current === 'words' ? 'phrases' : 'words';
        page = 0;
      } else if (actionId === 'next') page++;
      else if (actionId === 'prev') page--;
    },
  },
});
