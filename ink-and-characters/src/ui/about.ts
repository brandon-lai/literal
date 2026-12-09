import dictionary from '../data/dictionary.json';
import readingsData from '../data/readings.json';

const readings = readingsData.readings as Record<string, { pinyin: string; jyutping: string; meaning: string }>;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The dictionary as a table: a header row for each element, then its characters with their meanings and both readings. */
export function dictionaryHtml(): string {
  const groups = dictionary.elements.map((e) => {
    const chars = [e.primary, ...e.variants];
    const rows = chars.map((c) => {
      const r = readings[c];
      return `<tr><td lang="zh-Hant" class="dict-char">${esc(c)}</td><td>${esc(r?.meaning ?? '')}</td><td>${esc(r?.pinyin ?? '')}</td><td>${esc(r?.jyutping ?? '')}</td></tr>`;
    });
    return `<tbody><tr class="dict-group"><th scope="rowgroup" colspan="4">${esc(e.name)}</th></tr>${rows.join('')}</tbody>`;
  });
  return `<table class="dict"><caption class="sr-only">Every character in the painting, by what it paints</caption><thead><tr><th scope="col">Char&shy;acter</th><th scope="col">Meaning</th><th scope="col">Man&shy;darin</th><th scope="col">Can&shy;tonese</th></tr></thead>${groups.join('')}</table>`;
}
