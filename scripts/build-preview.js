'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const mini = path.join(root, 'miniprogram');
const target = path.join(root, 'preview');
const read = file => fs.readFileSync(file, 'utf8');
function browserCSS(css) {
  const names = { page: '.mini-page', view: 'wx-view', text: 'wx-text', button: 'wx-button', 'scroll-view': 'wx-scroll-view', picker: 'wx-picker' };
  return css.replace(/(-?(?:\d*\.)?\d+)rpx\b/g, (_, value) => String(Number((Number(value) * .52).toFixed(4))) + 'px')
    .replace(/(^|})([^{}]+)\{/g, (_, end, selector) => end + selector.replace(/(^|[\s,>+~(])(scroll-view|page|view|text|button|picker)(?=[\s,.#:\[\]>+~)]|$)/g, (_, prefix, name) => prefix + names[name]) + '{');
}
const appConfig = JSON.parse(read(path.join(mini, 'app.json')));
const manifest = { appConfig, appWXSS: browserCSS(read(path.join(mini, 'app.wxss'))), pages: {}, modules: {} };
for (const route of appConfig.pages) {
  manifest.pages[route] = { js: read(path.join(mini, route + '.js')), wxml: read(path.join(mini, route + '.wxml')),
    wxss: browserCSS(read(path.join(mini, route + '.wxss'))), config: JSON.parse(read(path.join(mini, route + '.json'))) };
}
for (const file of fs.readdirSync(path.join(mini, 'utils')).filter(name => name.endsWith('.js'))) {
  manifest.modules['/utils/' + file] = read(path.join(mini, 'utils', file));
}
// 预览始终隔离为本机演示，不受正式项目的云配置变化影响。
manifest.modules['/app.config.js'] = "module.exports = { mode: 'demo', cloudEnv: '' };";
function json(value) { return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')); }
function script(source) { return source.replace(/<\/script/gi, '<\\/script'); }
let inside = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<style>html,body{margin:0;padding:0;background:#f7f5ef}html{scrollbar-width:none}html::-webkit-scrollbar{display:none}body{overflow-x:hidden}'
  + read(path.join(target, 'runtime.css')) + '</style></head><body><div id="mini-root" class="mini-page"></div>'
  + '<script>' + script(read(path.join(target, 'runtime.js'))) + '</script><script>'
  + 'window.previewApp=window.MiniPreview.start(' + json(manifest) + ',{mount:document.getElementById("mini-root"),onRouteChange:function(info){parent.__onMiniRoute(info);}});'
  + '</script></body></html>';
// GitHub Pages 站点在仓库子路径下，绝对路径 /assets/... 会指到域名根；预览内改为相对路径。
inside = inside.split('"/assets/').join('"assets/').split("'/assets/").join("'assets/");
let html = read(path.join(target, 'shell.html'));
html = html.replace('/* SHELL_STYLE */', () => read(path.join(target, 'shell.css')))
  .replace('/* PREVIEW_DOCUMENT */', () => 'window.PREVIEW_DOCUMENT=' + json(inside) + ';')
  .replace('/* SHELL_CONTROLLER */', () => script(read(path.join(target, 'controller.js'))));
fs.writeFileSync(path.join(target, 'index.html'), html);
// 复制小程序静态图片，保证预览里的 /assets/... 路径可访问。
const assets = path.join(mini, 'assets');
if (fs.existsSync(assets)) { fs.rmSync(path.join(target, 'assets'), { recursive: true, force: true }); fs.cpSync(assets, path.join(target, 'assets'), { recursive: true }); }
console.log('已生成自包含交互预览：' + path.join(target, 'index.html'));
module.exports = { browserCSS };
