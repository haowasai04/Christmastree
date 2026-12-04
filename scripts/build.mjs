// 由单文件源 src/page.html 生成 public/：
// - offline.html：完整单文件，本地双击与「分享文件」都用它
// - index.html：网页版，字体、脚本与内置曲目拆进 assets/，文件名带内容哈希，长期缓存
// - diagnose.html：网页版加诊断面板，用来排查内置浏览器的兼容问题
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const src = (name) => join(root, 'src', name);
const OUT = join(root, 'public');
const ASSETS = join(OUT, 'assets');

const read = (path) => readFileSync(path, 'utf8');
const mb = (text) => `${(Buffer.byteLength(text) / 1024 / 1024).toFixed(2)} MB`;
const inlineSafe = (code, name) => {
  if (/<\/script|<!--/i.test(code)) throw new Error(`${name} 里不能出现 </script 或 <!--`);
  return code;
};

function replaceOnce(html, pattern, replace, label) {
  let hits = 0;
  const out = html.replace(pattern, (...args) => (hits++, typeof replace === 'function' ? replace(...args) : replace));
  if (hits !== 1) throw new Error(`${label} 应该匹配一次，实际 ${hits} 次`);
  return out;
}

/** 把 src/runtime.js 内联进单文件，并确保「更多」菜单里有分享链接与分享文件。可重复执行 */
function withRuntime(html) {
  const OPEN = '<script id="xmas-gift-runtime">';
  const SHARE = '<button type="button" class="pill" data-action="share" data-astro-cid-h63hbiql>分享链接</button>';
  const EXPORT = /<button type="button" class="pill" data-action="export" data-astro-cid-h63hbiql>(?:导出|导出文件|分享文件)<\/button>/;

  const start = html.indexOf(OPEN);
  if (start < 0) throw new Error('page.html 里没找到礼物脚本');
  html = html.slice(0, start) + OPEN + inlineSafe(read(src('runtime.js')), 'runtime.js') + html.slice(html.indexOf('</script>', start));

  const exportButton = html.match(EXPORT);
  if (!exportButton) throw new Error('page.html 里没找到分享文件按钮');
  const buttons = (html.includes(SHARE) ? '' : SHARE) + exportButton[0].replace(/>[^<]+</, '>分享文件<');
  html = html.replace(EXPORT, () => buttons);
  return html.replace(/<!-- 不常用的操作：[^>]*-->/, '<!-- 不常用的操作：保存截图、分享链接、分享文件、全屏、隐藏界面 -->');
}

/** 写进 assets/，返回站内地址。同样的内容得到同样的文件名 */
function emit(name, extension, bytes) {
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
  const file = `${name}.${hash}${extension}`;
  writeFileSync(join(ASSETS, file), bytes);
  return `/assets/${file}`;
}

/** 单文件拆成网页版：页面只留结构、样式与入口脚本，字体与脚本从 assets/ 取 */
function split(html) {
  // 字体：Long Cang 按字分片，拆开后只下载用到的分片
  html = html.replace(/url\(data:font\/(woff2|woff);base64,([A-Za-z0-9+/=]+)\)/g, (_, format, data) => `url(${emit('font', `.${format}`, Buffer.from(data, 'base64'))})`);

  // 内置曲目：网页版拆成 assets/ 下的文件，切到这首时才下载
  let trackData;
  html = replaceOnce(html, /<script type="text\/plain" id="xmas-track">([^<]*)<\/script>/, (_, data) => ((trackData = data), ''), '内置曲目');
  if (!trackData) throw new Error('内置曲目是空的');
  const trackUrl = emit('track', '.mp3', Buffer.from(trackData, 'base64'));
  html = replaceOnce(
    html,
    'fetch(`data:audio/mpeg;base64,`+document.getElementById(`xmas-track`).textContent)',
    () => `fetch(${JSON.stringify(trackUrl)})`,
    '内置曲目地址',
  );

  // 脚本：import map 从 data URL 改指向文件
  html = replaceOnce(
    html,
    /<script type="importmap">([^<]*)<\/script>/,
    (_, json) => {
      const map = JSON.parse(json);
      for (const [name, url] of Object.entries(map.imports)) {
        const code = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
        map.imports[name] = emit(name.replace('@xmas/', '').split('.')[0], '.js', code);
      }
      return `<script type="importmap">${JSON.stringify(map)}</script>`;
    },
    'import map',
  );

  if (/data:font\/|data:text\/javascript|type="text\/plain"/.test(html)) throw new Error('网页版里还有没拆出去的大件');
  return html;
}

const page = withRuntime(read(src('page.html')));
writeFileSync(src('page.html'), page);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(ASSETS, { recursive: true });

const site = split(page);
const diagnose = replaceOnce(site, '<meta charset="utf-8">', () => `<meta charset="utf-8"><script>${inlineSafe(read(src('diagnose.js')), 'diagnose.js')}</script>`, '诊断脚本插入点');

writeFileSync(join(OUT, 'offline.html'), page);
writeFileSync(join(OUT, 'index.html'), site);
writeFileSync(join(OUT, 'diagnose.html'), diagnose);
copyFileSync(src('_headers'), join(OUT, '_headers'));

console.log(`offline.html ${mb(page)}，index.html ${mb(site)}，diagnose.html ${mb(diagnose)}`);
