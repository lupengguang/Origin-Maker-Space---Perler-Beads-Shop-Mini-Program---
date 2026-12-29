'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const errors = [];
let count = 0;
function walk(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.json')) {
      try { JSON.parse(fs.readFileSync(file, 'utf8')); count++; } catch (error) { errors.push(file + ': ' + error.message); }
    } else if (entry.name.endsWith('.js')) {
      try { new vm.Script('(function(require,module,exports,__dirname,__filename){\n' + fs.readFileSync(file, 'utf8') + '\n})', { filename: file }); count++; }
      catch (error) { errors.push(file + ': ' + error.message); }
    }
  }
}
walk(root);
const config = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
const appRoot = path.join(root, config.miniprogramRoot);
const app = JSON.parse(fs.readFileSync(path.join(appRoot, 'app.json'), 'utf8'));
for (const page of app.pages) {
  for (const ext of ['js', 'json', 'wxml', 'wxss']) {
    if (!fs.existsSync(path.join(appRoot, page + '.' + ext))) errors.push('缺少页面文件: ' + page + '.' + ext);
  }
}
for (const item of (app.tabBar || {}).list || []) {
  if (!app.pages.includes(item.pagePath)) errors.push('tabBar 路径未注册: ' + item.pagePath);
}
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log(`已检查 ${count} 个 JavaScript/JSON 文件及 ${app.pages.length} 个页面的文件配套。此检查不代替微信开发者工具编译与真机验收。`);
