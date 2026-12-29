const ELEMENT_CLASS = {
  甲: 'bazi-wood',
  乙: 'bazi-wood',
  寅: 'bazi-wood',
  卯: 'bazi-wood',
  丙: 'bazi-fire',
  丁: 'bazi-fire',
  巳: 'bazi-fire',
  午: 'bazi-fire',
  戊: 'bazi-earth',
  己: 'bazi-earth',
  辰: 'bazi-earth',
  戌: 'bazi-earth',
  丑: 'bazi-earth',
  未: 'bazi-earth',
  庚: 'bazi-metal',
  辛: 'bazi-metal',
  申: 'bazi-metal',
  酉: 'bazi-metal',
  壬: 'bazi-water',
  癸: 'bazi-water',
  亥: 'bazi-water',
  子: 'bazi-water',
};

const STEMS = '甲乙丙丁戊己庚辛壬癸';
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
const PILLAR_LABELS = ['年柱', '月柱', '日柱', '时柱'];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseBaziText(raw) {
  let gender = '';
  let note = '';
  const bodyLines = [];

  for (const rawLine of String(raw || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^(?:乾造|男命|男)$/.test(line)) {
      gender = '乾造';
      continue;
    }
    if (/^(?:坤造|女命|女)$/.test(line)) {
      gender = '坤造';
      continue;
    }
    const noteMatch = line.match(/^(?:备注|说明|批注|描述|信息)[:：]\s*(.+)$/);
    if (noteMatch) {
      note = noteMatch[1].trim();
      continue;
    }
    const prefixMatch = line.match(/^(乾造|坤造)[:：\s]+(.+)$/);
    if (prefixMatch) {
      gender = prefixMatch[1];
      bodyLines.push(prefixMatch[2].trim());
      continue;
    }
    bodyLines.push(line);
  }

  const allChars = bodyLines.join(' ').replace(/[^甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥]/g, '');
  const pillars = [];

  if (bodyLines.length >= 2) {
    const stemsOnly = bodyLines[0].replace(/[^甲乙丙丁戊己庚辛壬癸]/g, '');
    const branchesOnly = bodyLines[1].replace(/[^子丑寅卯辰巳午未申酉戌亥]/g, '');
    if (stemsOnly.length === 4 && branchesOnly.length === 4) {
      for (let i = 0; i < 4; i++) {
        pillars.push([stemsOnly[i], branchesOnly[i]]);
      }
    }
  }

  if (pillars.length === 0) {
    const tokens = bodyLines
      .join(' ')
      .split(/[\s,，、/|]+/)
      .map((t) => t.replace(/[^甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥]/g, ''))
      .filter((t) => t.length === 2);

    if (tokens.length >= 4) {
      for (let i = 0; i < 4; i++) {
        pillars.push([tokens[i][0], tokens[i][1]]);
      }
    } else if (allChars.length >= 8) {
      for (let i = 0; i < 4; i++) {
        pillars.push([allChars[i * 2], allChars[i * 2 + 1]]);
      }
    }
  }

  return { gender, note, pillars };
}

function renderChar(ch) {
  const cls = ELEMENT_CLASS[ch] || '';
  return `<span class="bazi-char ${cls}">${escapeHtml(ch || '?')}</span>`;
}

export function renderBaziHtml(raw) {
  const { gender, note, pillars } = parseBaziText(raw);
  if (pillars.length !== 4) {
    return `<pre><code>${escapeHtml(raw)}</code></pre>`;
  }

  const badgeHtml = gender
    ? `<span class="bazi-badge">${escapeHtml(gender)}</span>`
    : '';
  const metaHtml = note
    ? `<span class="bazi-meta">${escapeHtml(note)}</span>`
    : '';
  const headerHtml =
    badgeHtml || metaHtml
      ? `<div class="bazi-header">${badgeHtml}${metaHtml}</div>`
      : '';

  const pillarsHtml = pillars
    .map(([stem, branch], idx) => {
      const cls = idx === 2 ? 'bazi-pillar bazi-pillar-day' : 'bazi-pillar';
      return `<div class="${cls}"><span class="bazi-pillar-label">${PILLAR_LABELS[idx]}</span>${renderChar(stem)}${renderChar(branch)}</div>`;
    })
    .join('');

  return `<div class="bazi-card" role="group" aria-label="四柱八字">${headerHtml}<div class="bazi-grid">${pillarsHtml}</div></div>`;
}

function walkAst(node) {
  if (!node || !Array.isArray(node.children)) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (child && child.type === 'code' && String(child.lang || '').toLowerCase() === 'bazi') {
      node.children[i] = {
        type: 'html',
        value: renderBaziHtml(child.value || ''),
      };
    } else {
      walkAst(child);
    }
  }
}

export function shikiBaziTransformer() {
  const el = (tagName, className, children) => ({
    type: 'element',
    tagName,
    properties: className ? { class: className } : {},
    children,
  });
  const text = (value) => ({ type: 'text', value });

  return {
    name: 'shiki-bazi-card',
    root(hast) {
      if (String(this.options?.lang || '').toLowerCase() !== 'bazi') return hast;
      const { gender, note, pillars } = parseBaziText(this.source || '');
      if (pillars.length !== 4) return hast;

      const cardChildren = [];
      if (gender || note) {
        const headerChildren = [];
        if (gender) headerChildren.push(el('span', 'bazi-badge', [text(gender)]));
        if (note) headerChildren.push(el('span', 'bazi-meta', [text(note)]));
        cardChildren.push(el('div', 'bazi-header', headerChildren));
      }

      const pillarNodes = pillars.map(([stem, branch], idx) => {
        const pCls = idx === 2 ? 'bazi-pillar bazi-pillar-day' : 'bazi-pillar';
        return el('div', pCls, [
          el('span', 'bazi-pillar-label', [text(PILLAR_LABELS[idx])]),
          el('span', `bazi-char ${ELEMENT_CLASS[stem] || ''}`.trim(), [text(stem)]),
          el('span', `bazi-char ${ELEMENT_CLASS[branch] || ''}`.trim(), [text(branch)]),
        ]);
      });

      cardChildren.push(el('div', 'bazi-grid', pillarNodes));

      return {
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'div',
            properties: {
              class: 'bazi-card',
              role: 'group',
              'aria-label': '四柱八字',
            },
            children: cardChildren,
          },
        ],
      };
    },
  };
}

export default function remarkBazi() {
  return (tree) => {
    walkAst(tree);
  };
}

export { STEMS, BRANCHES, ELEMENT_CLASS };
