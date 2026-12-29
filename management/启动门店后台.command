#!/bin/zsh
set -eu
cd -- "$(dirname -- "$0")"
runtime="$(command -v node || true)"
if [[ -z "$runtime" && -x /Applications/ChatGPT.app/Contents/Resources/node ]]; then
  runtime=/Applications/ChatGPT.app/Contents/Resources/node
fi
if [[ -z "$runtime" ]] || ! "$runtime" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  echo '请先安装 Node.js 22 或更高版本，然后重新打开。'
  read -r '?按回车关闭'
  exit 1
fi
url='http://127.0.0.1:4318'
is_workshop() {
  curl --noproxy '*' --silent --fail --max-time 1 "$url/api/session" |
    "$runtime" -e 'let s="";process.stdin.on("data",v=>s+=v);process.stdin.on("end",()=>{try{let d=JSON.parse(s);process.exit(d.mode==="demo"&&Object.hasOwn(d,"user")?0:1)}catch{process.exit(1)}})'
}
if is_workshop; then open "$url"; exit 0; fi
echo '原点创客空间 · 门店后台（本机演示）'
echo '此窗口运行期间后台可用，按 Ctrl+C 可停止。'
(
  for n in {1..30}; do
    sleep 0.4
    if is_workshop; then open "$url"; exit 0; fi
  done
) &
MANAGEMENT_MODE=demo MANAGEMENT_PORT=4318 exec "$runtime" server.js
