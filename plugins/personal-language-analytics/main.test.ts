const analytics = (globalThis as any).plugin;
function act(actionId: string): void {
  analytics.panel.onAction({ actionId });
}

function submit(committedText: string, isPaste = false): void {
  analytics.events.onTextCommitted({ committedText, isPaste });
}

function nodes(): XimeUiNode[] {
  return analytics.panel.state({ inputText: '不应记录的上下文' }).ui;
}

function rows(): string[] {
  return nodes().map(n => n.value ?? '').filter(v => /^\d+\. /.test(v));
}

function startEmpty(): void {
  act('clear');
  act('confirm');
  act('start');
  if (nodes()[0].label?.startsWith('短句')) act('switch');
  host.config.remove('words_k');
  host.config.remove('phrases_k');
}

test('首次需主动开启，忽略面板上下文、粘贴、号码、邮箱和链接', () => {
  submit('默认关闭');
  assert.equal(host.config.get('words'), null);
  assert.ok(nodes().some(n => n.key === 'start'));
  act('start');
  submit('粘贴内容', true);
  for (const s of ['验证码 １２３４', 'name@example.org', 'https://example.org', '👋。', '字'.repeat(300)]) submit(s);
  assert.deepEqual(rows(), []);
  assert.equal(host.config.get('words'), null);
  assert.equal(host.config.get('phrases'), null);
});

test('两个榜单独立计数，合并大小写与空白，按标点切分', () => {
  startEmpty();
  submit('明天，明天！我们明天见。');
  submit('Hello  Xime! hello xime');
  assert.deepEqual(rows(), ['1.  hello   2 次 · 33.3%', '2.  xime   2 次 · 33.3%', '3.  明天   2 次 · 33.3%']);
  act('switch');
  assert.deepEqual(rows(), ['1.  hello xime   2 次 · 66.7%', '2.  我们明天见   1 次 · 33.3%']);
  assert.deepEqual(analytics.panel.state({}).items, []);
});

test('按 Unicode 码点判断长度，不跨提交拼接或截断长句', () => {
  startEmpty();
  submit('𠮷野家店');
  submit('今天');
  submit('去哪里');
  submit('长'.repeat(25));
  assert.equal(rows().length, 3);
  act('switch');
  assert.deepEqual(rows(), []);
  submit('明天去哪里');
  assert.equal(rows().length, 1);
});

test('两个 Top-K 独立生效，缩小榜单不丢记录、不改变分母', () => {
  startEmpty();
  const fields = analytics.settings.schema();
  assert.deepEqual(fields.map((n: XimeUiNode) => n.key), ['words_k', 'phrases_k']);
  submit('苹果，西瓜，苹果。我们明天见！我们后天见。');
  host.config.set('words_k', '1');
  host.config.set('phrases_k', '2');
  assert.deepEqual(rows(), ['1.  苹果   2 次 · 66.7%']);
  assert.ok(nodes().some(n => n.value?.includes('前 1 项占 66.7%')));
  act('switch');
  assert.equal(rows().length, 2);
  act('switch');
  host.config.set('words_k', '2');
  assert.equal(rows().length, 2);
  for (const [value, k] of [['-3', '1'], ['0', '1'], ['101', '100'], ['1.5', '10'], ['', '10'], ['abc', '10']]) {
    host.config.set('words_k', value);
    assert.equal(nodes()[0].label, '词语热榜 · Top ' + k);
  }
});

test('翻页延续排名，缩小 K 和切换榜单后页码有效', () => {
  startEmpty();
  host.config.set('words_k', '11');
  submit('alpha beta charlie delta echo fox golf hotel india juliet kilo lima');
  assert.equal(rows().length, 10);
  assert.ok(nodes().some(n => n.key === 'next'));
  act('next');
  assert.deepEqual(rows(), ['11.  kilo   1 次 · 8.3%']);
  assert.ok(!nodes().some(n => n.key === 'next'));
  act('prev');
  assert.ok(rows()[0].startsWith('1.  alpha'));
  act('next');
  host.config.set('words_k', '3');
  assert.equal(rows().length, 3);
  act('switch');
  assert.equal(rows().length, 0);
});

test('暂停保留数据，清空需确认并保留设置', () => {
  startEmpty();
  submit('你好！今天见个面');
  act('pause');
  submit('再见');
  act('clear');
  act('cancel');
  assert.equal(rows().length, 1);
  act('confirm');
  assert.equal(rows().length, 1);
  host.config.set('words_k', '7');
  act('clear');
  act('confirm');
  assert.equal(host.config.get('words'), null);
  assert.equal(host.config.get('phrases'), null);
  assert.equal(host.config.get('words_k'), '7');
  assert.equal(host.config.get('recording'), 'false');
});

test('容量有界，优先保留高频项', () => {
  startEmpty();
  submit('常用，常用');
  for (let i = 0; i < 520; i += 20) {
    submit(Array.from({ length: 20 }, (_, j) => '词' + String.fromCharCode(0x4e00 + i + j)).join('，'));
  }
  assert.equal(host.config.getJson<unknown[]>('words')?.length, 512);
  assert.ok(rows()[0].includes('常用'));
});
