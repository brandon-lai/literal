import dictionary from '../data/dictionary.json';
import readingsData from '../data/readings.json';

const readings = readingsData.readings as Record<string, { pinyin: string; jyutping: string; meaning: string }>;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The dictionary as a table: each element, its characters, their meanings and both readings. */
export function dictionaryHtml(): string {
  const groups = dictionary.elements.map((e) => {
    const chars = [e.primary, ...e.variants];
    const rows = chars.map((c, i) => {
      const r = readings[c];
      const head = i === 0 ? `<th scope="rowgroup" rowspan="${chars.length}">${esc(e.name)}</th>` : '';
      return `<tr>${head}<td lang="zh-Hant" class="dict-char">${esc(c)}</td><td>${esc(r?.meaning ?? '')}</td><td>${esc(r?.pinyin ?? '')}</td><td>${esc(r?.jyutping ?? '')}</td></tr>`;
    });
    return `<tbody>${rows.join('')}</tbody>`;
  });
  return `<table class="dict"><thead><tr><th scope="col">Element</th><th scope="col">Character</th><th scope="col">Meaning</th><th scope="col">Mandarin</th><th scope="col">Cantonese</th></tr></thead>${groups.join('')}</table>`;
}
